import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SendChatMessage, type BotToolResult, type CommandResult } from "stelisjs";
import { dispatch } from "stelisjs/testing";
import {
  AddBreakpoint,
  ListReviews,
  LoadDiff,
  ReadGuideDiff,
  RequestGuide,
} from "../commands/commands.ts";
import { DebuggerOpened, GuideChosen, ReviewSelected } from "../events/events.ts";
import { NO_GUIDE, UNFINISHED } from "../events/projection.ts";
import type { GuideRequest } from "../bots/requests.ts";
import { breakpointView, debuggerView, guidesDot } from "../ui/reviewer/guides/Guide.tsx";
import {
  create,
  guidesOf,
  lookup,
  makeRepo,
  open,
  outcome,
  patch,
  refused,
  requests,
  reviewOf,
  session,
  write,
} from "./guides.ts";
import { apply, foldStore } from "./store.ts";

let repo: string;

beforeEach(async () => {
  repo = await makeRepo();
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("the debugging sessions", () => {
  test("a request carries the reviewer's instructions and the bot may write several sessions", async () => {
    let asked: GuideRequest[] = [];
    const reviewId = await open(repo, async (session) => {
      asked = requests(session.messages);
      for (const { reviewId } of asked) {
        await write(session, reviewId, "Unknown email");
        await write(session, reviewId, "Wrong password");
      }
    });
    await dispatch(RequestGuide, { reviewId, instructions: "  One session per use case.  " });
    expect(asked).toMatchObject([
      { reviewId, instructions: "One session per use case.", files: [{ path: "src/auth.ts" }] },
    ]);
    const review = await reviewOf(reviewId);
    expect(Object.values(review.guides)).toMatchObject([
      {
        title: "Unknown email",
        scenario: "Alice tries Unknown email.",
        status: "done",
        steps: [
          { title: "Looking the user up", breakpoint: lookup },
          { title: "Refusing the login", breakpoint: refused },
        ],
      },
      { title: "Wrong password", status: "done" },
    ]);
    expect(review.guideRequests).toMatchObject([
      { instructions: "One session per use case.", status: "done" },
    ]);
  });

  test("asking again adds sessions next to the earlier ones", async () => {
    const reviewId = await open(repo, session);
    await dispatch(RequestGuide, { reviewId });
    await dispatch(RequestGuide, { reviewId, instructions: "Only the tests." });
    expect((await guidesOf(reviewId)).map(({ status }) => status)).toEqual(["done", "done"]);
    expect((await reviewOf(reviewId)).guideRequests).toHaveLength(2);
  });

  test("the bot reads the diff with both line numbers and little context", async () => {
    let diff = "";
    const reviewId = await open(repo, async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const read = outcome(await session.tool(ReadGuideDiff, { reviewId }));
      diff = String(read.result?.["diff"]);
    });
    await dispatch(RequestGuide, { reviewId });
    expect(diff.split("\n")).toEqual([
      "## src/auth.ts (part unstaged)",
      "1 1  export function login(email: string, password: string) {",
      "2 2    const user = findUser(email);",
      "  3 +  if (!user) return { ok: false };",
      "3 4    const token = sign(user.id, password);",
      "4 5    return { ok: true, token };",
      "5 6  }",
    ]);
  });

  test("a session left unfinished fails with its run and keeps its breakpoints", async () => {
    const reviewId = await open(repo, async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Start");
      await session.tool(AddBreakpoint, {
        guideId,
        title: "Start",
        body: "Begin.",
        breakpoint: lookup,
      });
    });
    await dispatch(RequestGuide, { reviewId });
    expect(await guidesOf(reviewId)).toMatchObject([
      { status: "failed", reason: UNFINISHED, steps: [{ title: "Start" }] },
    ]);
  });

  test("a request whose run writes no session fails and stays in the debugger", async () => {
    const reviewId = await open(repo, () => undefined);
    await dispatch(RequestGuide, { reviewId, instructions: "Focus on errors." });
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    expect(debuggerView(viewing)).toMatchObject({
      open: false,
      loaded: true,
      guides: [],
      requests: [{ instructions: "Focus on errors.", status: "failed", reason: NO_GUIDE }],
    });
    expect(guidesDot(viewing)).toBe("failed");
    expect(debuggerView(apply(viewing, DebuggerOpened.create({}))).open).toBe(true);
  });

  test("a reload with the same code keeps the sessions current", async () => {
    let added: BotToolResult | undefined;
    let created!: () => void;
    const guideExists = new Promise<void>((resolve) => (created = resolve));
    let release!: () => void;
    const reloaded = new Promise<void>((resolve) => (release = resolve));
    const reviewId = await open(repo, async (session) => {
      const [{ reviewId }] = requests(session.messages) as [GuideRequest];
      const guideId = await create(session, reviewId, "Before");
      created();
      await reloaded;
      added = await session.tool(AddBreakpoint, {
        guideId,
        title: "Later",
        body: "Later.",
        breakpoint: lookup,
      });
    });
    await dispatch(RequestGuide, { reviewId });
    await guideExists;
    await dispatch(LoadDiff, { reviewId });
    release();
    const [guide] = await guidesOf(reviewId);
    expect(guide?.outdated).toBeUndefined();
    expect(guide?.steps).toHaveLength(1);
    expect(added).toMatchObject({ status: "done" });
  });

  test("a reload with changed code outdates the sessions, which refuse new breakpoints", async () => {
    let refusal: BotToolResult | undefined;
    let created!: () => void;
    const guideExists = new Promise<void>((resolve) => (created = resolve));
    let release!: () => void;
    const reloaded = new Promise<void>((resolve) => (release = resolve));
    let loaded = patch;
    const reviewId = await open(
      repo,
      async (session) => {
        const [{ reviewId }] = requests(session.messages) as [GuideRequest];
        const guideId = await create(session, reviewId, "Before");
        created();
        await reloaded;
        refusal = await session.tool(AddBreakpoint, {
          guideId,
          title: "Late",
          body: "Late.",
          breakpoint: lookup,
        });
      },
      () => loaded,
    );
    await dispatch(RequestGuide, { reviewId });
    await guideExists;
    loaded = patch.map((line) => line.replace("ok: false", "ok: false, user"));
    await dispatch(LoadDiff, { reviewId });
    release();
    expect(await guidesOf(reviewId)).toMatchObject([{ outdated: true, steps: [] }]);
    expect(refusal).toMatchObject({
      status: "rejected",
      reason: expect.stringMatching(/changed/),
    });
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    const [guide] = await guidesOf(reviewId);
    expect(
      debuggerView(apply(viewing, GuideChosen.create({ guideId: guide!.guideId }))),
    ).toMatchObject({ guides: [{ outdated: true }] });
  });

  test("a reviewer who asks in the chat gets sessions the bot creates for their review", async () => {
    let listed: CommandResult<typeof ListReviews> | undefined;
    const reviewId = await open(repo, async (session) => {
      listed = outcome(await session.tool(ListReviews, {})).result as typeof listed;
      const [review] = listed!.reviews;
      await write(session, review!.reviewId, "Login flow");
    });
    await dispatch(SendChatMessage, { bot: "debugger", content: "step through a login please" });
    expect(listed?.reviews).toMatchObject([{ reviewId, loaded: true, guides: [] }]);
    expect(await guidesOf(reviewId)).toMatchObject([{ title: "Login flow", status: "done" }]);
    const viewing = apply(foldStore(), ReviewSelected.create({ reviewId }));
    const [guide] = await guidesOf(reviewId);
    expect(
      breakpointView(apply(viewing, GuideChosen.create({ guideId: guide!.guideId }))),
    ).toMatchObject({ title: "Looking the user up", outdated: false });
  });
});
