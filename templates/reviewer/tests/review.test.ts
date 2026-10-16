import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp, type TestAppOptions } from "stelisjs/testing";
import type { Envelope } from "stelisjs/events";
import config from "../config.ts";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  RecordExplanation,
} from "../commands/commands.ts";
import { reviewProjection, UNANSWERED } from "../events/projection.ts";
import type { PartSnapshot, Range } from "../events/schema.ts";
import type { ReviewRequest } from "../bots/shared.ts";
import { explainer, refactorer, requests } from "./bots.ts";

const repo = "/Users/me/git/app";
const parts: PartSnapshot[] = [
  {
    part: "diff",
    patchFile: ".stelis/reviews/r/s/diff.patch",
    files: [{ path: "src/auth.ts", status: "modified", additions: 2, deletions: 0 }],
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
    bots: { explainer, refactorer },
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

async function chunkIn(
  reviewId: string,
  snapshotId: string,
  category: "explain" | "refactor" | "done",
) {
  const outcome = await app.send(CreateChunk.create({ reviewId, snapshotId, category, ranges }));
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

  test("a relative repository is rejected and opens nothing", async () => {
    app = await testApp(config);
    seen = 0;
    await app.send(OpenReview.create({ repo: "git/app", mode: "working", refs: {} }));
    expect(await appendedSinceLastCheck()).toEqual(["OpenReview", "stelis.CommandRejected"]);
    expect((await state()).reviews).toEqual({});
  });
});

describe("asking the explainer", () => {
  test("an explain chunk is sent to the explainer, which reads it and records an explanation", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "explain");
    expect(await appendedSinceLastCheck()).toEqual([
      "CreateChunk",
      "ChunkCreated",
      "stelis.SendChatMessage",
      "stelis.ChatOpened",
      "stelis.ChatMessageReceived",
      "stelis.RunStarted",
      "ReadChunk",
      "ExplanationRequested",
      "RecordExplanation",
      "ExplanationRecorded",
      "stelis.RunSucceeded",
      "stelis.BotSessionSucceeded",
    ]);
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "explain",
      requests: [{ kind: "explain", status: "done", body: `Explains ${chunkId}.` }],
    });
  });

  test("a chunk asked for while the explainer is busy is answered by its next session", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    let sessions = 0;
    const { reviewId, snapshotId } = await openReview({
      bots: {
        explainer: async (session) => {
          if (++sessions === 1) await busy;
          await explainer(session);
        },
      },
    });
    const first = await chunkIn(reviewId, snapshotId, "explain");
    const second = await chunkIn(reviewId, snapshotId, "explain");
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
    const { reviewId, snapshotId } = await openReview({ bots: { explainer: () => {} } });
    const chunkId = await chunkIn(reviewId, snapshotId, "explain");
    await app.settled();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: UNANSWERED },
    ]);
  });

  test("a session that crashes fails the request with its exit code", async () => {
    const { reviewId, snapshotId } = await openReview({
      bots: {
        explainer: () => {
          throw new Error("claude crashed");
        },
      },
    });
    const chunkId = await chunkIn(reviewId, snapshotId, "explain");
    await app.settled();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: "the session exited with code 1" },
    ]);
  });

  test("an explanation for a request the chunk never made is rejected", async () => {
    const { reviewId, snapshotId } = await openReview({
      bots: {
        explainer: async (session) => {
          const [{ chunkId }] = requests(session.messages) as [ReviewRequest];
          const requestId = "00000000-0000-4000-8000-0000000000ff";
          await session.tool(RecordExplanation, { chunkId, requestId, body: "Why." });
        },
      },
    });
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "explain");
    expect(await appendedSinceLastCheck()).toContain("stelis.CommandRejected");
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { status: "failed", reason: UNANSWERED },
    ]);
  });
});

describe("asking the refactorer", () => {
  test("a refactor chunk comes back with a proposed patch", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "refactor");
    expect(await appendedSinceLastCheck()).toEqual([
      "CreateChunk",
      "ChunkCreated",
      "stelis.SendChatMessage",
      "stelis.ChatOpened",
      "stelis.ChatMessageReceived",
      "stelis.RunStarted",
      "ReadChunk",
      "ExplanationRequested",
      "ProposeRefactor",
      "RefactorProposed",
      "stelis.RunSucceeded",
      "stelis.BotSessionSucceeded",
    ]);
    expect((await state()).reviews[reviewId]!.chunks[chunkId]!.requests).toMatchObject([
      { kind: "refactor", status: "done", summary: "Inline the helper." },
    ]);
  });
});

describe("moving chunks", () => {
  test("a done chunk asks no bot until it moves to refactor", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    const chunkId = await chunkIn(reviewId, snapshotId, "done");
    expect(await appendedSinceLastCheck()).toEqual(["CreateChunk", "ChunkCreated"]);
    await app.send(MoveChunk.create({ reviewId, chunkId, category: "refactor" }));
    expect(await appendedSinceLastCheck()).toEqual(
      expect.arrayContaining(["MoveChunk", "ChunkMoved", "RefactorProposed"]),
    );
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "refactor",
      requests: [{ kind: "refactor", status: "done" }],
    });
  });

  test("moving an explained chunk back to review keeps its explanation", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId, "explain");
    await app.settled();
    await app.send(MoveChunk.create({ reviewId, chunkId, category: "review" }));
    await appendedSinceLastCheck();
    expect((await state()).reviews[reviewId]!.chunks[chunkId]).toMatchObject({
      category: "review",
      requests: [{ status: "done", body: `Explains ${chunkId}.` }],
    });
  });

  test("a chunk with no ranges, or left in review, is rejected", async () => {
    const { reviewId, snapshotId } = await openReview();
    await appendedSinceLastCheck();
    await app.send(CreateChunk.create({ reviewId, snapshotId, category: "review", ranges }));
    await app.send(CreateChunk.create({ reviewId, snapshotId, category: "done", ranges: [] }));
    expect(await appendedSinceLastCheck()).toEqual([
      "CreateChunk",
      "stelis.CommandRejected",
      "CreateChunk",
      "stelis.CommandRejected",
    ]);
  });
});
