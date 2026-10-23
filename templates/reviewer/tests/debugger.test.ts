import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { BotToolResult, CommandResult } from "stelisjs";
import { dispatch, expectRejected } from "stelisjs/testing";
import {
  AddBreakpoint,
  ListReviews,
  ReadReviewFile,
  ReadPatches,
  ReadSource,
  RequestGuide,
  ShowGuideStep,
} from "../commands/commands.ts";
import {
  DebuggerOpened,
  FileSelected,
  GuideChosen,
  GuideClosed,
  ReviewSelected,
} from "../events/events.ts";
import type { Breakpoint } from "../events/schema.ts";
import type { GuideRequest } from "../bots/requests.ts";
import { breakpointView, debuggerView } from "../ui/reviewer/guides/Guide.tsx";
import { gutterChanges, parsePatch } from "../ui/reviewer/shared/patch-model.ts";
import {
  create,
  guidesOf,
  lookup,
  makeRepo,
  open,
  outcome,
  refused,
  requests,
  reviewOf,
  session,
  source,
  write,
} from "./guides.ts";
import { apply, foldStore, uiDispatch } from "./store.ts";

let repo: string;

beforeEach(async () => {
  repo = await makeRepo();
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("the debugger", () => {
  test("the gutter marks each added line and the spot a removed block left, in the new file's numbering", () => {
    const [file] = parsePatch(
      "unstaged",
      [
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1,4 +1,4 @@",
        " a",
        "-old",
        "-older",
        "+new",
        " b",
        "-c",
        "+d",
        "@@ -20,2 +20,1 @@",
        " y",
        "-z",
      ].join("\n"),
    );
    expect(gutterChanges(file!)).toEqual([
      { line: 2, kind: "deleted" },
      { line: 2, kind: "added" },
      { line: 4, kind: "deleted" },
      { line: 4, kind: "added" },
      { line: 21, kind: "deleted" },
    ]);
  });

  test("a breakpoint past the end of the file, in a missing file or on a variable the file never names is refused", async () => {
    const refusals: BotToolResult[] = [];
    const reviewId = await open(repo, async (session) => {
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
    await dispatch(RequestGuide, { reviewId });
    expect(await guidesOf(reviewId)).toMatchObject([{ steps: [] }]);
    expect(refusals).toMatchObject([
      { status: "rejected", reason: expect.stringMatching(/7 lines.*line 40/) },
      { status: "rejected", reason: expect.stringMatching(/src\/missing\.ts/) },
      { status: "rejected", reason: expect.stringMatching(/never mentions session/) },
    ]);
  });

  test("a finished session takes no more breakpoints", async () => {
    let guideId = "";
    const reviewId = await open(repo, async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      guideId = await write(session, reviewId, "Unknown email");
    });
    await dispatch(RequestGuide, { reviewId });
    await expectRejected(
      AddBreakpoint,
      { guideId, title: "Late", body: "Late.", breakpoint: lookup },
      /already finished/,
    );
  });

  test("the bot sees each session when it lists the reviews", async () => {
    let listed: CommandResult<typeof ListReviews> | undefined;
    const reviewId = await open(repo, async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      await write(session, reviewId, "Unknown email");
      listed = outcome(await session.tool(ListReviews, {})).result as typeof listed;
    });
    await dispatch(RequestGuide, { reviewId });
    expect(listed?.reviews).toMatchObject([
      { reviewId, guides: [{ title: "Unknown email", status: "done" }] },
    ]);
  });

  test("the code at a breakpoint is read from the tree the diff adds to", async () => {
    const reviewId = await open(repo, session);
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

  test("choosing a session in the dialog closes it and opens the breakpoint in the main pane, stepping moves it, and a file from the tree puts the diff back", async () => {
    const reviewId = await open(repo, session);
    await dispatch(RequestGuide, { reviewId });
    const [guide] = await guidesOf(reviewId);
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    expect(breakpointView(viewing)).toBeUndefined();

    const opened = apply(viewing, DebuggerOpened.create({}));
    expect(debuggerView(opened)).toMatchObject({
      open: true,
      guides: [{ title: "Unknown email" }],
    });
    const chosen = apply(opened, GuideChosen.create({ guideId: guide!.guideId }));
    expect(debuggerView(chosen).open).toBe(false);
    expect(breakpointView(chosen)).toMatchObject({
      index: 0,
      part: "unstaged",
      title: "Looking the user up",
      body: "The email is not registered.",
      breakpoint: lookup,
      marks: [
        { index: 0, line: 2, title: "Looking the user up" },
        { index: 1, line: 3, title: "Refusing the login" },
      ],
      changes: [],
      source: undefined,
    });

    const snapshotId = chosen.reviews.reviews[reviewId]!.snapshot!.snapshotId;
    const patched = await uiDispatch(
      chosen,
      ReadPatches.create({ reviewId, snapshotId, parts: ["unstaged"] }),
    );
    expect(breakpointView(patched)?.changes).toEqual([{ line: 3, kind: "added" }]);
    const read = await uiDispatch(
      patched,
      ReadSource.create({ reviewId, snapshotId, path: "src/auth.ts" }),
    );
    expect(breakpointView(read)?.source).toMatchObject({ status: "read", text: source.join("\n") });

    const stepped = await uiDispatch(read, ShowGuideStep.create({ index: 1 }));
    expect(breakpointView(stepped)).toMatchObject({
      index: 1,
      title: "Refusing the login",
      body: "Nothing was found, so the run leaves here.",
      breakpoint: refused,
    });
    expect(stepped.sidebar.selected).toBeUndefined();
    expect(
      breakpointView(await uiDispatch(stepped, ShowGuideStep.create({ index: 2 }))),
    ).toMatchObject({ index: 1 });

    const file = {
      treePath: "unstaged/src/auth.ts",
      part: "unstaged" as const,
      path: "src/auth.ts",
    };
    const diffed = apply(stepped, FileSelected.create({ file }));
    expect(breakpointView(diffed)).toBeUndefined();

    const back = apply(diffed, GuideChosen.create({ guideId: guide!.guideId }));
    expect(breakpointView(back)).toMatchObject({ index: 1 });
    expect(breakpointView(apply(back, GuideClosed.create({})))).toBeUndefined();
  });

  test("each session keeps its own breakpoint", async () => {
    const reviewId = await open(repo, async (session) => {
      for (const { reviewId } of requests(session.messages)) {
        await write(session, reviewId, "First");
        await write(session, reviewId, "Second");
      }
    });
    await dispatch(RequestGuide, { reviewId });
    const [first, second] = await guidesOf(reviewId);
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    const chosen = apply(viewing, GuideChosen.create({ guideId: first!.guideId }));
    const stepped = await uiDispatch(chosen, ShowGuideStep.create({ index: 1 }));
    const switched = apply(stepped, GuideChosen.create({ guideId: second!.guideId }));
    expect(breakpointView(switched)).toMatchObject({ guide: { title: "Second" }, index: 0 });
    const back = apply(switched, GuideChosen.create({ guideId: first!.guideId }));
    expect(breakpointView(back)).toMatchObject({ guide: { title: "First" }, index: 1 });
  });
});
