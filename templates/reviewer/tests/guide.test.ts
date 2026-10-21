import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SendChatMessage, type BotToolResult } from "stelisjs";
import { testApp, type FakeBot, type FakeBotSession, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import {
  AddGuideStep,
  CreateGuide,
  FinishGuide,
  ListReviews,
  LoadDiff,
  OpenReview,
  ReadGuideDiff,
  RequestGuide,
  ShowGuideStep,
} from "../commands/commands.ts";
import { GuideChosen, ReviewSelected } from "../events/events.ts";
import { NO_GUIDE, reviewProjection, UNFINISHED, type Review } from "../events/projection.ts";
import type { GuideLocation } from "../events/schema.ts";
import type { GuideRequest } from "../bots/guide.ts";
import { guidesDot, guidesSidebar } from "../ui/reviewer/guides/GuidesSidebar.tsx";
import { guideFocus, guideView } from "../ui/reviewer/main/GuidePanel.tsx";
import { apply, dispatch, foldStore } from "./store.ts";

const patch = [
  "diff --git a/src/auth.ts b/src/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/src/auth.ts",
  "+++ b/src/auth.ts",
  "@@ -1,12 +1,13 @@",
  ...Array.from({ length: 9 }, (_, index) => ` const x${index + 1} = ${index + 1};`),
  "-const a = 1;",
  "+const a = 2;",
  "+const b = 3;",
  " const d = 4;",
  " const e = 5;",
];
const added: GuideLocation = {
  part: "diff",
  file: "src/auth.ts",
  side: "additions",
  start: 10,
  end: 11,
};

let dir: string;
let loaded: string[];
let app: TestApp;

beforeEach(async () => {
  loaded = patch;
  dir = await mkdtemp(join(tmpdir(), "reviewer-guide-"));
});

afterEach(async () => {
  await app?.stop();
  await rm(dir, { recursive: true, force: true });
});

const requests = (messages: readonly { content: string }[]) =>
  messages.map((message) => JSON.parse(message.content) as GuideRequest);

function outcome(result: BotToolResult) {
  if (!("status" in result)) throw new Error("The tool started a workflow.");
  return result;
}

async function open(guide: FakeBot) {
  app = await testApp(config, {
    bots: { guide },
    steps: async ({ runId }) => {
      const patchFile = join(dir, `${runId}.patch`);
      await writeFile(patchFile, `${loaded.join("\n")}\n`);
      return {
        parts: [
          {
            part: "diff",
            patchFile,
            files: [{ path: "src/auth.ts", status: "modified", additions: 2, deletions: 1 }],
            trees: { deletions: "index", additions: "worktree" },
          },
        ],
      };
    },
  });
  const opened = await app.send(
    OpenReview.create({ repo: "me/app", mode: "commit", refs: { commit: "abc123" } }),
  );
  const { reviewId } = opened.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  return reviewId;
}

async function reviewOf(reviewId: string): Promise<Review> {
  await app.settled();
  return (await app.fold(reviewProjection)).reviews[reviewId]!;
}

async function guidesOf(reviewId: string) {
  return Object.values((await reviewOf(reviewId)).guides);
}

async function create(session: FakeBotSession, reviewId: string, title: string) {
  const created = outcome(await session.tool(CreateGuide, { reviewId, title }));
  return (created.result as { guideId: string }).guideId;
}

async function write(session: FakeBotSession, reviewId: string, title: string) {
  const guideId = await create(session, reviewId, title);
  await session.tool(AddGuideStep, { guideId, title: "What changes", body: "Overview." });
  await session.tool(AddGuideStep, {
    guideId,
    title: "The new values",
    body: "a moves to 2.",
    location: added,
  });
  await session.tool(FinishGuide, { guideId });
  return guideId;
}

const tour: FakeBot = async (session) => {
  for (const { reviewId } of requests(session.messages)) await write(session, reviewId, "Tour");
};

describe("the guides", () => {
  test("a request carries the reviewer's instructions and the bot may write several guides", async () => {
    let asked: GuideRequest[] = [];
    const reviewId = await open(async (session) => {
      asked = requests(session.messages);
      for (const { reviewId } of asked) {
        await write(session, reviewId, "Signing in");
        await write(session, reviewId, "Signing out");
      }
    });
    await app.send(RequestGuide.create({ reviewId, instructions: "  One guide per use case.  " }));
    expect(asked).toMatchObject([
      { reviewId, instructions: "One guide per use case.", files: [{ path: "src/auth.ts" }] },
    ]);
    const review = await reviewOf(reviewId);
    expect(Object.values(review.guides)).toMatchObject([
      {
        title: "Signing in",
        status: "done",
        steps: [{ title: "What changes" }, { location: added }],
      },
      { title: "Signing out", status: "done" },
    ]);
    expect(review.guideRequests).toMatchObject([
      { instructions: "One guide per use case.", status: "done" },
    ]);
  });

  test("asking again adds guides next to the earlier ones", async () => {
    const reviewId = await open(tour);
    await app.send(RequestGuide.create({ reviewId }));
    await app.settled();
    await app.send(RequestGuide.create({ reviewId, instructions: "Only the tests." }));
    expect((await guidesOf(reviewId)).map(({ status }) => status)).toEqual(["done", "done"]);
    expect((await reviewOf(reviewId)).guideRequests).toHaveLength(2);
  });

  test("the bot reads the diff with both line numbers and little context", async () => {
    let diff = "";
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const read = outcome(await session.tool(ReadGuideDiff, { reviewId }));
      diff = String(read.result?.["diff"]);
    });
    await app.send(RequestGuide.create({ reviewId }));
    await app.settled();
    expect(diff.split("\n")).toEqual([
      "## src/auth.ts (part diff)",
      "…",
      " 7  7  const x7 = 7;",
      " 8  8  const x8 = 8;",
      " 9  9  const x9 = 9;",
      "10    -const a = 1;",
      "   10 +const a = 2;",
      "   11 +const b = 3;",
      "11 12  const d = 4;",
      "12 13  const e = 5;",
    ]);
  });

  test("a step pointing at lines outside the diff is refused", async () => {
    let refused: BotToolResult | undefined;
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Somewhere");
      refused = await session.tool(AddGuideStep, {
        guideId,
        title: "Somewhere",
        body: "Nowhere.",
        location: { ...added, start: 40, end: 41 },
      });
    });
    await app.send(RequestGuide.create({ reviewId }));
    expect(await guidesOf(reviewId)).toMatchObject([{ steps: [] }]);
    expect(refused).toMatchObject({ status: "rejected", reason: expect.stringMatching(/40–41/) });
  });

  test("a guide left unfinished fails with its session and keeps its steps", async () => {
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Start");
      await session.tool(AddGuideStep, { guideId, title: "Start", body: "Begin." });
    });
    await app.send(RequestGuide.create({ reviewId }));
    expect(await guidesOf(reviewId)).toMatchObject([
      { status: "failed", reason: UNFINISHED, steps: [{ title: "Start" }] },
    ]);
  });

  test("a request whose session writes no guide fails and stays in the sidebar", async () => {
    const reviewId = await open(() => undefined);
    await app.send(RequestGuide.create({ reviewId, instructions: "Focus on errors." }));
    const viewing = apply(await foldStore(app), ReviewSelected.create({ reviewId }));
    expect(guidesSidebar(viewing)).toMatchObject({
      guides: [],
      requests: [{ instructions: "Focus on errors.", status: "failed", reason: NO_GUIDE }],
    });
    expect(guidesDot(viewing)).toBe("failed");
  });

  test("a reload with the same code keeps the guides current", async () => {
    let added: BotToolResult | undefined;
    let created!: () => void;
    const guideExists = new Promise<void>((resolve) => (created = resolve));
    let release!: () => void;
    const reloaded = new Promise<void>((resolve) => (release = resolve));
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Before");
      created();
      await reloaded;
      added = await session.tool(AddGuideStep, { guideId, title: "Later", body: "Later." });
    });
    await app.send(RequestGuide.create({ reviewId }));
    await guideExists;
    await app.send(LoadDiff.create({ reviewId }));
    release();
    const [guide] = await guidesOf(reviewId);
    expect(guide?.outdated).toBeUndefined();
    expect(guide?.steps).toHaveLength(1);
    expect(added).toMatchObject({ status: "done" });
  });

  test("a reload with changed code outdates the guides, which refuse new steps", async () => {
    let refused: BotToolResult | undefined;
    let created!: () => void;
    const guideExists = new Promise<void>((resolve) => (created = resolve));
    let release!: () => void;
    const reloaded = new Promise<void>((resolve) => (release = resolve));
    const reviewId = await open(async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Before");
      created();
      await reloaded;
      refused = await session.tool(AddGuideStep, { guideId, title: "Late", body: "Late." });
    });
    await app.send(RequestGuide.create({ reviewId }));
    await guideExists;
    loaded = patch.map((line) => line.replace("const b = 3;", "const b = 4;"));
    await app.send(LoadDiff.create({ reviewId }));
    release();
    expect(await guidesOf(reviewId)).toMatchObject([{ outdated: true, steps: [] }]);
    expect(refused).toMatchObject({
      status: "rejected",
      reason: expect.stringMatching(/changed/),
    });
    const viewing = apply(await foldStore(app), ReviewSelected.create({ reviewId }));
    const [guide] = await guidesOf(reviewId);
    expect(
      guideView(apply(viewing, GuideChosen.create({ guideId: guide!.guideId }))),
    ).toMatchObject({ outdated: true });
  });

  test("a reviewer who asks in the chat gets guides the bot creates for their review", async () => {
    const reviewId = await open(async (session) => {
      const listed = outcome(await session.tool(ListReviews, {}));
      const [review] = (listed.result as { reviews: { reviewId: string }[] }).reviews;
      await write(session, review!.reviewId, "Login flow");
    });
    await app.send(
      SendChatMessage.create({ bot: "guide", content: "a guide per use case please" }),
    );
    expect(await guidesOf(reviewId)).toMatchObject([{ title: "Login flow", status: "done" }]);
  });

  test("choosing a guide shows it, and each guide keeps its own step", async () => {
    const reviewId = await open(async (session) => {
      for (const { reviewId } of requests(session.messages)) {
        await write(session, reviewId, "First");
        await write(session, reviewId, "Second");
      }
    });
    await app.send(RequestGuide.create({ reviewId }));
    const [first, second] = await guidesOf(reviewId);
    const viewing = apply(await foldStore(app), ReviewSelected.create({ reviewId }));
    expect(guideView(viewing)).toBeUndefined();

    const chosen = apply(viewing, GuideChosen.create({ guideId: first!.guideId }));
    expect(guideView(chosen)).toMatchObject({ guide: { title: "First" }, index: 0 });
    expect(chosen.sidebar.selected).toBeUndefined();

    const stepped = await dispatch(app, chosen, ShowGuideStep.create({ index: 1 }));
    expect(stepped.sidebar).toMatchObject({
      tab: "review",
      selected: { part: "diff", path: "src/auth.ts", treePath: "src/auth.ts" },
    });
    expect(guideFocus(stepped)).toMatchObject(added);

    const switched = apply(stepped, GuideChosen.create({ guideId: second!.guideId }));
    expect(guideView(switched)).toMatchObject({ guide: { title: "Second" }, index: 0 });
    const back = apply(switched, GuideChosen.create({ guideId: first!.guideId }));
    expect(guideView(back)).toMatchObject({ index: 1 });
  });
});
