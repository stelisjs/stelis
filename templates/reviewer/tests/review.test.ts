import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp, type TestAppOptions } from "stelisjs/testing";
import type { Envelope } from "stelisjs/events";
import { join } from "node:path";
import config from "../config.ts";
import { reviewsDir } from "../handlers/reviews.ts";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  RecordExplanation,
} from "../commands/commands.ts";
import { reviewProjection, UNANSWERED } from "../events/projection.ts";
import type { PartSnapshot, Range } from "../events/schema.ts";
import type { AgentRequest } from "../bots/agent.ts";
import { agent, requests } from "./bots.ts";

const repo = "me/app";
const parts: PartSnapshot[] = [
  {
    part: "diff",
    patchFile: ".stelis/reviews/r/s/diff.patch",
    files: [{ path: "src/auth.ts", status: "modified", additions: 2, deletions: 0 }],
    trees: { deletions: "index", additions: "worktree" },
  },
];
const ranges: Range[] = [
  { part: "diff", file: "src/auth.ts", side: "additions", start: 12, end: 13, lines: ["+a", "+b"] },
];

let app: TestApp;
let seen = 0;

afterEach(async () => {
  await app?.stop();
});

async function appendedSinceLastCheck(): Promise<string[]> {
  await app.settled();
  const events: Envelope[] = await app.events();
  const fresh = events.slice(seen);
  seen = events.length;
  return fresh.map((event) => event.type);
}

async function state() {
  return await app.fold(reviewProjection);
}

async function openReview(options: TestAppOptions = {}) {
  app = await testApp(config, {
    steps: () => ({ parts }),
    bots: { agent },
    ...options,
  });
  seen = 0;
  const open = await app.send(
    OpenReview.create({ repo, mode: "range", refs: { base: "main", head: "feature/x" } }),
  );
  const { reviewId } = open.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  const snapshotId = (await state()).reviews[reviewId]!.snapshot?.snapshotId ?? "";
  return { reviewId, snapshotId };
}

async function chunkIn(reviewId: string, snapshotId: string, prompt?: string) {
  const category = prompt === undefined ? "done" : "agent";
  const outcome = await app.send(
    CreateChunk.create({ reviewId, snapshotId, category, ranges, prompt }),
  );
  return (outcome.result as { chunkId: string }).chunkId;
}

describe("opening a review", () => {
  test("loads the diff in a workflow step and records its snapshot", async () => {
    const { reviewId } = await openReview();
    expect(await appendedSinceLastCheck()).toEqual([
      "OpenReview",
      "ReviewOpened",
      "LoadDiff",
      "stelis.RunStarted",
      "stelis.RunSucceeded",
      "stelis.WorkflowStepSucceeded",
      "DiffLoaded",
      "stelis.WorkflowSucceeded",
    ]);
    expect((await state()).reviews[reviewId]).toMatchObject({
      repo,
      dir: join(reviewsDir, "me/app", "main...feature-x"),
      mode: "range",
      refs: { base: "main", head: "feature/x" },
      snapshot: { parts },
    });
  });

  test("a diff step that fails leaves its reason on the review", async () => {
    const { reviewId } = await openReview({
      steps: () => {
        throw new Error("unknown revision feature/x");
      },
    });
    expect(await appendedSinceLastCheck()).toEqual([
      "OpenReview",
      "ReviewOpened",
      "LoadDiff",
      "stelis.RunStarted",
      "stelis.RunFailed",
      "stelis.WorkflowStepFailed",
      "DiffLoadFailed",
      "stelis.WorkflowSucceeded",
    ]);
    const review = (await state()).reviews[reviewId]!;
    expect(review.snapshot).toBeUndefined();
    expect(review.loadError).toBe("unknown revision feature/x");
  });

  test("a GitHub URL names the repository and its folder", async () => {
    app = await testApp(config);
    const opened = await app.send(
      OpenReview.create({ repo: "https://github.com/me/app.git", mode: "pr", refs: { pr: 7 } }),
    );
    const { reviewId } = opened.result as { reviewId: string };
    expect((await state()).reviews[reviewId]).toMatchObject({
      repo: "me/app",
      dir: join(reviewsDir, "me/app", "pr-7"),
    });
  });

  test("a working tree review reads the repository itself", async () => {
    app = await testApp(config);
    const opened = await app.send(
      OpenReview.create({ repo: "/Users/me/git/app", mode: "working", refs: {} }),
    );
    const { reviewId } = opened.result as { reviewId: string };
    expect((await state()).reviews[reviewId]).toMatchObject({
      repo: "/Users/me/git/app",
      dir: "/Users/me/git/app",
    });
  });

  test("a path is not a GitHub repository", async () => {
    app = await testApp(config);
    const outcome = await app.send(
      OpenReview.create({ repo: "/Users/me/git/app", mode: "commit", refs: { commit: "abc" } }),
    );
    expect(outcome.status).toBe("rejected");
    expect(outcome.reason).toMatch(/owner\/name/);
  });

  test("a relative repository is rejected and opens nothing", async () => {
    app = await testApp(config);
    seen = 0;
    await app.send(OpenReview.create({ repo: "git/app", mode: "working", refs: {} }));
    expect(await appendedSinceLastCheck()).toEqual(["OpenReview", "stelis.CommandRejected"]);
    expect((await state()).reviews).toEqual({});
  });
});

describe("asking the agent", () => {
  test("a question is sent to the agent, which records an explanation", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "What do these lines do?");
    expect(await appendedSinceLastCheck()).toEqual([
      "CreateChunk",
      "ChunkCreated",
      "stelis.SendChatMessage",
      "stelis.ChatOpened",
      "stelis.ChatMessageReceived",
      "stelis.RunStarted",
      "RecordExplanation",
      "AgentAsked",
      "ExplanationRecorded",
      "stelis.RunSucceeded",
      "stelis.BotSessionSucceeded",
    ]);
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "agent",
      requests: [
        { prompt: "What do these lines do?", status: "done", body: `Explains ${chunkId}.` },
      ],
    });
  });

  test("a question that asks for a refactor comes back with a proposed patch", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "Refactor this.");
    expect(await appendedSinceLastCheck()).toEqual(
      expect.arrayContaining(["AgentAsked", "ProposeRefactor", "RefactorProposed"]),
    );
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { prompt: "Refactor this.", status: "done", summary: "Inline the helper." },
    ]);
  });

  test("a question asked while the agent is busy is answered by its next session", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    let sessions = 0;
    const { reviewId, snapshotId } = await openReview({
      bots: {
        agent: async (session) => {
          if (++sessions === 1) await busy;
          await agent(session);
        },
      },
    });
    const first = await chunkIn(reviewId, snapshotId, "Why?");
    const second = await chunkIn(reviewId, snapshotId, "Why?");
    await app.settled();
    const chunks = () => state().then((s) => s.reviews[reviewId]!.chunks);
    expect((await chunks())[first]!.requests[0]!.status).toBe("running");
    expect((await chunks())[second]!.requests[0]!.status).toBe("requested");

    release();
    await app.settled();
    const [one, two] = [
      (await chunks())[first]!.requests[0]!,
      (await chunks())[second]!.requests[0]!,
    ];
    expect([one.status, two.status]).toEqual(["done", "done"]);
    expect(one.runId).not.toBe(two.runId);
    expect(one.chatId).toBe(two.chatId);
  });

  test("a session that ends without answering fails the request", async () => {
    const { reviewId, snapshotId } = await openReview({ bots: { agent: () => {} } });
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    await app.settled();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: UNANSWERED },
    ]);
  });

  test("a session that crashes fails the request with its exit code", async () => {
    const { reviewId, snapshotId } = await openReview({
      bots: {
        agent: () => {
          throw new Error("claude crashed");
        },
      },
    });
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    await app.settled();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: "the session exited with code 1" },
    ]);
  });

  test("an explanation for a request the chunk never made is rejected", async () => {
    const { reviewId, snapshotId } = await openReview({
      bots: {
        agent: async (session) => {
          const [{ chunkId }] = requests(session.messages) as [AgentRequest];
          const requestId = "00000000-0000-4000-8000-0000000000ff";
          await session.tool(RecordExplanation, { chunkId, requestId, body: "Why." });
        },
      },
    });
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    expect(await appendedSinceLastCheck()).toContain("stelis.CommandRejected");
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: UNANSWERED },
    ]);
  });
});

describe("moving chunks", () => {
  test("a done chunk asks nothing until it moves to the agent with a question", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId);
    expect(await appendedSinceLastCheck()).toEqual(["CreateChunk", "ChunkCreated"]);
    await app.send(
      MoveChunk.create({ reviewId, chunkId, category: "agent", prompt: "Refactor this." }),
    );
    expect(await appendedSinceLastCheck()).toEqual(
      expect.arrayContaining(["MoveChunk", "ChunkMoved", "RefactorProposed"]),
    );
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "agent",
      requests: [{ prompt: "Refactor this.", status: "done" }],
    });
  });

  test("moving an answered chunk back to review keeps its answer", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    await app.settled();
    await app.send(MoveChunk.create({ reviewId, chunkId, category: "review" }));
    await appendedSinceLastCheck();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "review",
      requests: [{ status: "done", body: `Explains ${chunkId}.` }],
    });
  });

  test("a chunk with no ranges, left in review, or sent to the agent without a question is rejected", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    await app.send(CreateChunk.create({ reviewId, snapshotId, category: "review", ranges }));
    await app.send(CreateChunk.create({ reviewId, snapshotId, category: "done", ranges: [] }));
    await app.send(CreateChunk.create({ reviewId, snapshotId, category: "agent", ranges }));
    expect(await appendedSinceLastCheck()).toEqual([
      "CreateChunk",
      "stelis.CommandRejected",
      "CreateChunk",
      "stelis.CommandRejected",
      "CreateChunk",
      "stelis.CommandRejected",
    ]);
  });
});
