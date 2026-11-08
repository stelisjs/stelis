import { describe, expect, test } from "vitest";
import {
  app,
  appended,
  bots,
  dispatch,
  expectEvent,
  expectProjection,
  expectRejected,
  expectTypes,
  state,
  steps,
} from "stelisjs/testing";
import { join } from "node:path";
import { reviewsDir } from "../handlers/reviews.ts";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  RecordExplanation,
} from "../commands/commands.ts";
import {
  AgentAsked,
  ChunkCreated,
  ChunkMoved,
  DiffLoaded,
  DiffLoadFailed,
  ExplanationRecorded,
  RefactorProposed,
  ReviewOpened,
} from "../events/events.ts";
import { reviewProjection, UNANSWERED } from "../events/projection.ts";
import type { PartSnapshot, Range } from "../events/schema.ts";
import type { AgentRequest } from "../bots/agent.ts";
import { agent, requests } from "./bots.ts";

const repo = "me/app";
const refs = { base: "main", head: "feature/x" };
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

const review = (reviewId: string) => state(reviewProjection).reviews[reviewId]!;

async function openReview() {
  steps(() => ({ parts }));
  bots({ agent });
  const { reviewId } = await dispatch(OpenReview, { repo, mode: "range", refs });
  await dispatch(LoadDiff, { reviewId });
  return { reviewId, snapshotId: review(reviewId).snapshot!.snapshotId };
}

async function chunkIn(reviewId: string, snapshotId: string, prompt?: string) {
  const category = prompt === undefined ? "done" : "agent";
  const { chunkId } = await dispatch(CreateChunk, {
    reviewId,
    snapshotId,
    category,
    ranges,
    prompt,
  });
  return chunkId;
}

describe("opening a review", () => {
  test("loads the diff in a workflow step and records its snapshot", async () => {
    steps(() => ({ parts }));
    const { reviewId } = await dispatch(OpenReview, { repo, mode: "range", refs });
    expectTypes(OpenReview, ReviewOpened);
    await dispatch(LoadDiff, { reviewId });
    expectTypes(
      LoadDiff,
      "stelis.RunStarted",
      "stelis.RunSucceeded",
      "stelis.WorkflowStepSucceeded",
      DiffLoaded,
      "stelis.WorkflowSucceeded",
    );
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          repo,
          dir: join(reviewsDir, "me/app", "main...feature-x"),
          mode: "range",
          refs,
          snapshot: { parts },
        },
      },
    });
  });

  test("a diff step that fails leaves its reason on the review", async () => {
    steps(() => {
      throw new Error("unknown revision feature/x");
    });
    const { reviewId } = await dispatch(OpenReview, { repo, mode: "range", refs });
    await dispatch(LoadDiff, { reviewId });
    expectTypes(
      LoadDiff,
      "stelis.RunStarted",
      "stelis.RunFailed",
      "stelis.WorkflowStepFailed",
      DiffLoadFailed,
      "stelis.WorkflowSucceeded",
    );
    expectProjection(reviewProjection, {
      reviews: { [reviewId]: { snapshot: undefined, loadError: "unknown revision feature/x" } },
    });
  });

  test("a GitHub URL names the repository and its folder", async () => {
    const { reviewId } = await dispatch(OpenReview, {
      repo: "https://github.com/me/app.git",
      mode: "pr",
      refs: { pr: 7 },
    });
    expectProjection(reviewProjection, {
      reviews: { [reviewId]: { repo: "me/app", dir: join(reviewsDir, "me/app", "pr-7") } },
    });
  });

  test("a working tree review reads the repository itself", async () => {
    const { reviewId } = await dispatch(OpenReview, {
      repo: "/Users/me/git/app",
      mode: "working",
      refs: {},
    });
    expectProjection(reviewProjection, {
      reviews: { [reviewId]: { repo: "/Users/me/git/app", dir: "/Users/me/git/app" } },
    });
  });

  test("a path is not a GitHub repository", async () => {
    await expectRejected(
      OpenReview,
      { repo: "/Users/me/git/app", mode: "commit", refs: { commit: "abc" } },
      /owner\/name/,
    );
  });

  test("a relative repository is rejected and opens nothing", async () => {
    await expectRejected(OpenReview, { repo: "git/app", mode: "working", refs: {} });
    expectTypes(OpenReview, "stelis.CommandRejected");
    expect(state(reviewProjection).reviews).toEqual({});
  });
});

describe("asking the agent", () => {
  test("a question is sent to the agent, which records an explanation", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId, "What do these lines do?");
    expectTypes(
      CreateChunk,
      ChunkCreated,
      "stelis.SendChatMessage",
      "stelis.ChatOpened",
      "stelis.ChatMessageReceived",
      "stelis.RunStarted",
      "stelis.ChatToolStarted",
      RecordExplanation,
      AgentAsked,
      ExplanationRecorded,
      "stelis.ChatToolFinished",
      "stelis.RunSucceeded",
      "stelis.BotSessionSucceeded",
    );
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: {
            [chunkId]: {
              category: "agent",
              requests: [
                { prompt: "What do these lines do?", status: "done", body: `Explains ${chunkId}.` },
              ],
            },
          },
        },
      },
    });
  });

  test("a question that asks for a refactor comes back with a proposed patch", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId, "Refactor this.");
    expectEvent(AgentAsked, { chunkId });
    expectEvent(RefactorProposed, { chunkId });
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: {
            [chunkId]: {
              requests: [
                { prompt: "Refactor this.", status: "done", summary: "Inline the helper." },
              ],
            },
          },
        },
      },
    });
  });

  test("a question asked while the agent is busy is answered by its next session", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    let sessions = 0;
    const { reviewId, snapshotId } = await openReview();
    bots({
      agent: async (session) => {
        if (++sessions === 1) await busy;
        await agent(session);
      },
    });
    const first = await chunkIn(reviewId, snapshotId, "Why?");
    const second = await chunkIn(reviewId, snapshotId, "Why?");
    const request = (chunkId: string) => review(reviewId).chunks[chunkId]!.requests[0]!;
    expect(request(first).status).toBe("running");
    expect(request(second).status).toBe("requested");

    release();
    await app().settled();
    const [one, two] = [request(first), request(second)];
    expect([one.status, two.status]).toEqual(["done", "done"]);
    expect(one.runId).not.toBe(two.runId);
    expect(one.chatId).toBe(two.chatId);
  });

  test("a session that ends without answering fails the request", async () => {
    const { reviewId, snapshotId } = await openReview();
    bots({ agent: () => {} });
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: { [chunkId]: { requests: [{ status: "failed", reason: UNANSWERED }] } },
        },
      },
    });
  });

  test("a session that crashes fails the request with its exit code", async () => {
    const { reviewId, snapshotId } = await openReview();
    bots({
      agent: () => {
        throw new Error("claude crashed");
      },
    });
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: {
            [chunkId]: {
              requests: [{ status: "failed", reason: "the session exited with code 1" }],
            },
          },
        },
      },
    });
  });

  test("an explanation for a request the chunk never made is rejected", async () => {
    const { reviewId, snapshotId } = await openReview();
    bots({
      agent: async (session) => {
        const [{ chunkId }] = requests(session.messages) as [AgentRequest];
        const requestId = "00000000-0000-4000-8000-0000000000ff";
        await session.tool(RecordExplanation, { chunkId, requestId, body: "Why." });
      },
    });
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    expect(appended().map((entry) => entry.type)).toContain("stelis.CommandRejected");
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: { [chunkId]: { requests: [{ status: "failed", reason: UNANSWERED }] } },
        },
      },
    });
  });
});

describe("moving chunks", () => {
  test("a done chunk asks nothing until it moves to the agent with a question", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId);
    expectTypes(CreateChunk, ChunkCreated);
    await dispatch(MoveChunk, { reviewId, chunkId, category: "agent", prompt: "Refactor this." });
    expectEvent(ChunkMoved, { chunkId, category: "agent" });
    expectEvent(RefactorProposed, { chunkId });
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: {
            [chunkId]: {
              category: "agent",
              requests: [{ prompt: "Refactor this.", status: "done" }],
            },
          },
        },
      },
    });
  });

  test("moving an answered chunk back to review keeps its answer", async () => {
    const { reviewId, snapshotId } = await openReview();
    const chunkId = await chunkIn(reviewId, snapshotId, "Why?");
    await dispatch(MoveChunk, { reviewId, chunkId, category: "review" });
    expectProjection(reviewProjection, {
      reviews: {
        [reviewId]: {
          chunks: {
            [chunkId]: {
              category: "review",
              requests: [{ status: "done", body: `Explains ${chunkId}.` }],
            },
          },
        },
      },
    });
  });

  test("a chunk with no ranges, left in review, or sent to the agent without a question is rejected", async () => {
    const { reviewId, snapshotId } = await openReview();
    await expectRejected(CreateChunk, { reviewId, snapshotId, category: "review", ranges });
    await expectRejected(CreateChunk, { reviewId, snapshotId, category: "done", ranges: [] });
    await expectRejected(CreateChunk, { reviewId, snapshotId, category: "agent", ranges });
    expectTypes(CreateChunk, "stelis.CommandRejected");
  });
});
