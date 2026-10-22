import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { BotToolResult, CommandResult } from "stelisjs";
import {
  app,
  bots,
  dispatch,
  expectRejected,
  state,
  steps,
  type FakeBot,
  type FakeBotSession,
} from "stelisjs/testing";
import {
  AddBreakpoint,
  AddGuideStep,
  CreateDebugGuide,
  CreateGuide,
  FinishGuide,
  ListReviews,
  LoadDiff,
  OpenReview,
  ReadReviewFile,
  ReadSource,
  RequestGuide,
  ShowGuideStep,
} from "../commands/commands.ts";
import { FileSelected, GuideChosen, ReviewSelected } from "../events/events.ts";
import { reviewProjection, type Review } from "../events/projection.ts";
import type { Breakpoint } from "../events/schema.ts";
import type { GuideRequest } from "../bots/requests.ts";
import { breakpointView, guideView } from "../ui/reviewer/guides/Guide.tsx";
import { guidesSidebar } from "../ui/reviewer/guides/GuidesSidebar.tsx";
import { apply, foldStore, uiDispatch } from "./store.ts";

const source = [
  "export function login(email: string, password: string) {",
  "  const user = findUser(email);",
  "  if (!user) return { ok: false };",
  "  const token = sign(user.id, password);",
  "  return { ok: true, token };",
  "}",
  "",
];
const patch = [
  "diff --git a/src/auth.ts b/src/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/src/auth.ts",
  "+++ b/src/auth.ts",
  "@@ -1,5 +1,6 @@",
  " export function login(email: string, password: string) {",
  "   const user = findUser(email);",
  "+  if (!user) return { ok: false };",
  "   const token = sign(user.id, password);",
  "   return { ok: true, token };",
  " }",
];
const lookup: Breakpoint = {
  file: "src/auth.ts",
  line: 2,
  variables: [
    { name: "email", value: '"alice@example.com"' },
    { name: "user", value: "undefined" },
  ],
};
const refused: Breakpoint = {
  file: "src/auth.ts",
  line: 3,
  variables: [{ name: "user", value: "undefined" }],
};

let repo: string;

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), "reviewer-debugger-"));
  await mkdir(join(repo, "src"));
  await writeFile(join(repo, "src/auth.ts"), source.join("\n"));
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

const requests = (messages: readonly { content: string }[]) =>
  messages.map((message) => JSON.parse(message.content) as GuideRequest);

function outcome(result: BotToolResult) {
  if (!("status" in result)) throw new Error("The tool started a workflow.");
  return result;
}

async function open(debuggerBot: FakeBot, guide: FakeBot = () => undefined) {
  bots({ debugger: debuggerBot, guide });
  steps(async ({ runId }) => {
    const patchFile = join(repo, `${runId}.patch`);
    await writeFile(patchFile, `${patch.join("\n")}\n`);
    return {
      parts: [
        {
          part: "unstaged",
          patchFile,
          files: [{ path: "src/auth.ts", status: "modified", additions: 1, deletions: 0 }],
          trees: { deletions: "index", additions: "worktree" },
        },
      ],
    };
  });
  const { reviewId } = await dispatch(OpenReview, { repo, mode: "working", refs: {} });
  await dispatch(LoadDiff, { reviewId });
  return reviewId;
}

async function reviewOf(reviewId: string): Promise<Review> {
  await app().settled();
  return state(reviewProjection).reviews[reviewId]!;
}

async function guidesOf(reviewId: string) {
  return Object.values((await reviewOf(reviewId)).guides);
}

async function create(session: FakeBotSession, reviewId: string, title: string) {
  const created = outcome(
    await session.tool(CreateDebugGuide, { reviewId, title, scenario: `Alice tries ${title}.` }),
  );
  return (created.result as CommandResult<typeof CreateDebugGuide>).guideId;
}

async function write(session: FakeBotSession, reviewId: string, title: string) {
  const guideId = await create(session, reviewId, title);
  await session.tool(AddBreakpoint, {
    guideId,
    title: "Looking the user up",
    body: "The email is not registered.",
    breakpoint: lookup,
  });
  await session.tool(AddBreakpoint, {
    guideId,
    title: "Refusing the login",
    body: "Nothing was found, so the run leaves here.",
    breakpoint: refused,
  });
  await session.tool(FinishGuide, { guideId });
  return guideId;
}

const session: FakeBot = async (session) => {
  for (const { reviewId } of requests(session.messages))
    await write(session, reviewId, "Unknown email");
};

describe("the debugging sessions", () => {
  test("a debugger request goes to the debugger bot, which steps one use case through the code", async () => {
    let asked: GuideRequest[] = [];
    let toured = false;
    const reviewId = await open(
      async (session) => {
        asked = requests(session.messages);
        for (const { reviewId } of asked) await write(session, reviewId, "Unknown email");
      },
      () => {
        toured = true;
      },
    );
    await dispatch(RequestGuide, { reviewId, kind: "debug", instructions: " Unknown email. " });
    const review = await reviewOf(reviewId);
    expect(toured).toBe(false);
    expect(asked).toMatchObject([{ reviewId, instructions: "Unknown email." }]);
    expect(Object.values(review.guides)).toMatchObject([
      {
        kind: "debug",
        title: "Unknown email",
        scenario: "Alice tries Unknown email.",
        status: "done",
        steps: [
          { title: "Looking the user up", breakpoint: lookup },
          { title: "Refusing the login", breakpoint: refused },
        ],
      },
    ]);
    expect(review.guideRequests).toMatchObject([{ kind: "debug", status: "done" }]);
  });

  test("a breakpoint past the end of the file, in a missing file or on a variable the file never names is refused", async () => {
    const refusals: BotToolResult[] = [];
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Somewhere");
      const attempt = (breakpoint: Breakpoint) =>
        session.tool(AddBreakpoint, { guideId, title: "Somewhere", body: "Nowhere.", breakpoint });
      refusals.push(
        await attempt({ ...lookup, line: 40 }),
        await attempt({ ...lookup, file: "src/missing.ts" }),
        await attempt({ ...lookup, variables: [{ name: "session", value: "{}" }] }),
      );
    });
    await dispatch(RequestGuide, { reviewId, kind: "debug" });
    expect(await guidesOf(reviewId)).toMatchObject([{ steps: [] }]);
    expect(refusals).toMatchObject([
      { status: "rejected", reason: expect.stringMatching(/7 lines.*line 40/) },
      { status: "rejected", reason: expect.stringMatching(/src\/missing\.ts/) },
      { status: "rejected", reason: expect.stringMatching(/never mentions session/) },
    ]);
  });

  test("tour steps and breakpoints each go to their own kind of guide", async () => {
    let debugId = "";
    let tourId = "";
    const reviewId = await open(
      async (session) => {
        const [{ reviewId }] = requests(session.messages) as [GuideRequest];
        debugId = await create(session, reviewId, "Debug");
      },
      async (session) => {
        const [{ reviewId }] = requests(session.messages) as [GuideRequest];
        const tour = outcome(await session.tool(CreateGuide, { reviewId, title: "Tour" }));
        tourId = (tour.result as CommandResult<typeof CreateGuide>).guideId;
      },
    );
    await dispatch(RequestGuide, { reviewId, kind: "debug" });
    await dispatch(RequestGuide, { reviewId, kind: "tour" });
    await expectRejected(
      AddGuideStep,
      { guideId: debugId, title: "Step", body: "Step." },
      /debugging session.*AddBreakpoint/,
    );
    await expectRejected(
      AddBreakpoint,
      { guideId: tourId, title: "Pause", body: "Pause.", breakpoint: lookup },
      /tour.*AddGuideStep/,
    );
  });

  test("the bot sees the kind of each guide when it lists the reviews", async () => {
    let listed: CommandResult<typeof ListReviews> | undefined;
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      await write(session, reviewId, "Unknown email");
      listed = outcome(await session.tool(ListReviews, {})).result as typeof listed;
    });
    await dispatch(RequestGuide, { reviewId, kind: "debug" });
    expect(listed?.reviews).toMatchObject([
      { reviewId, guides: [{ kind: "debug", title: "Unknown email", status: "done" }] },
    ]);
  });

  test("the code at a breakpoint is read from the tree the diff adds to", async () => {
    const reviewId = await open(session);
    const { snapshot } = await reviewOf(reviewId);
    const read = await dispatch(ReadReviewFile, {
      reviewId,
      snapshotId: snapshot!.snapshotId,
      path: "src/auth.ts",
    });
    expect(read.text).toBe(source.join("\n"));
    await expectRejected(
      ReadReviewFile,
      { reviewId, snapshotId: snapshot!.snapshotId, path: "../etc" },
      /inside the repository/,
    );
  });

  test("choosing a session opens its breakpoint in the main pane, stepping moves it, and a file from the tree puts the diff back", async () => {
    const reviewId = await open(session);
    await dispatch(RequestGuide, { reviewId, kind: "debug" });
    const [guide] = await guidesOf(reviewId);
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    expect(guidesSidebar(viewing).guides).toMatchObject([{ kind: "debug" }]);
    expect(breakpointView(viewing)).toBeUndefined();

    const chosen = apply(viewing, GuideChosen.create({ guideId: guide!.guideId }));
    expect(guideView(chosen)).toMatchObject({ index: 0 });
    expect(breakpointView(chosen)).toMatchObject({
      index: 0,
      part: "unstaged",
      breakpoint: lookup,
      marks: [
        { index: 0, line: 2, title: "Looking the user up" },
        { index: 1, line: 3, title: "Refusing the login" },
      ],
      source: undefined,
    });

    const read = await uiDispatch(
      chosen,
      ReadSource.create({
        reviewId,
        snapshotId: chosen.reviews.reviews[reviewId]!.snapshot!.snapshotId,
        path: "src/auth.ts",
      }),
    );
    expect(breakpointView(read)?.source).toMatchObject({ status: "read", text: source.join("\n") });

    const stepped = await uiDispatch(read, ShowGuideStep.create({ index: 1 }));
    expect(breakpointView(stepped)).toMatchObject({ index: 1, breakpoint: refused });
    expect(stepped.sidebar.selected).toBeUndefined();

    const file = {
      treePath: "unstaged/src/auth.ts",
      part: "unstaged" as const,
      path: "src/auth.ts",
    };
    const diffed = apply(stepped, FileSelected.create({ file }));
    expect(breakpointView(diffed)).toBeUndefined();
    expect(guideView(diffed)).toMatchObject({ index: 1 });

    const back = apply(diffed, GuideChosen.create({ guideId: guide!.guideId }));
    expect(breakpointView(back)).toMatchObject({ index: 1 });
  });
});
