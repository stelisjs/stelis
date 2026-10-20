import {
  BOT_SESSION_RUN_TYPE,
  ChatMessageReceived,
  eventUnion,
  projection,
  RunFailed,
  RunStarted,
  RunSucceeded,
} from "stelisjs/events";
import type { z } from "zod";
import {
  AgentAsked,
  ChunkCreated,
  ChunkMoved,
  DiffLoaded,
  DiffLoadFailed,
  ExplanationRecorded,
  LinesReturned,
  PullRequestRead,
  RefactorProposed,
  ReviewOpened,
} from "./events.ts";
import {
  BOT,
  type Category,
  type Mode,
  type PartSnapshot,
  type PullRequest,
  type Range,
  type Refs,
  withoutLines,
} from "./schema.ts";

export const ReviewEvent = eventUnion(
  ReviewOpened,
  DiffLoaded,
  PullRequestRead,
  DiffLoadFailed,
  ChunkCreated,
  ChunkMoved,
  LinesReturned,
  AgentAsked,
  ExplanationRecorded,
  RefactorProposed,
  ChatMessageReceived,
  RunStarted,
  RunSucceeded,
  RunFailed,
);
export type ReviewEvent = z.infer<typeof ReviewEvent>;

export type RequestStatus = "requested" | "running" | "done" | "failed";
export interface Request {
  requestId: string;
  prompt: string;
  status: RequestStatus;
  chatId: string;
  messageId: string;
  askedAt: string;
  runId?: string;
  reason?: string;
  body?: string;
  summary?: string;
  patch?: string;
}
export interface Chunk {
  chunkId: string;
  snapshotId: string;
  category: Category;
  ranges: Range[];
  requests: Request[];
}
export interface Snapshot {
  snapshotId: string;
  loadedAt: string;
  parts: PartSnapshot[];
}
export interface Review {
  reviewId: string;
  repo: string;
  dir: string;
  mode: Mode;
  refs: Refs;
  openedAt: string;
  pullRequest?: PullRequest;
  snapshot?: Snapshot;
  loadError?: string;
  chunks: Record<string, Chunk>;
}
interface Sessions {
  waiting: Record<string, string[]>;
  runOf: Record<string, string>;
  ended: Record<string, string>;
  requestOf: Record<string, { reviewId: string; chunkId: string; requestId: string }>;
}
export interface State {
  reviews: Record<string, Review>;
  sessions: Sessions;
}
export const initial: State = {
  reviews: {},
  sessions: { waiting: {}, runOf: {}, ended: {}, requestOf: {} },
};

export const UNANSWERED = "the session ended without recording an answer";

export function reviews(state: State, event: ReviewEvent): State {
  switch (event.type) {
    case "ReviewOpened": {
      const { reviewId, ...review } = event.payload;
      return {
        ...state,
        reviews: { ...state.reviews, [reviewId]: { reviewId, ...review, chunks: {} } },
      };
    }
    case "DiffLoaded": {
      const { reviewId, ...snapshot } = event.payload;
      return withReview(state, reviewId, (review) => ({
        ...review,
        snapshot,
        loadError: undefined,
      }));
    }
    case "PullRequestRead": {
      const { reviewId, pullRequest } = event.payload;
      return withReview(state, reviewId, (review) => ({ ...review, pullRequest }));
    }
    case "DiffLoadFailed": {
      const { reviewId, reason } = event.payload;
      return withReview(state, reviewId, (review) => ({ ...review, loadError: reason }));
    }
    case "ChunkCreated": {
      const { reviewId, chunkId, snapshotId, category, ranges } = event.payload;
      return withReview(state, reviewId, (review) => ({
        ...review,
        chunks: {
          ...review.chunks,
          [chunkId]: { chunkId, snapshotId, category, ranges, requests: [] },
        },
      }));
    }
    case "ChunkMoved": {
      const { reviewId, chunkId, category } = event.payload;
      return withChunk(state, reviewId, chunkId, (chunk) => ({ ...chunk, category }));
    }
    case "LinesReturned": {
      const { reviewId, chunkId, ranges } = event.payload;
      return withReview(state, reviewId, (review) => {
        const chunk = review.chunks[chunkId];
        if (!chunk) return review;
        const left = withoutLines(chunk.ranges, ranges);
        const chunks = { ...review.chunks, [chunkId]: { ...chunk, ranges: left } };
        if (!left.length) delete chunks[chunkId];
        return { ...review, chunks };
      });
    }
    case "AgentAsked":
      return requested(state, event.payload);
    case "ExplanationRecorded": {
      const { reviewId, chunkId, requestId, body } = event.payload;
      return withRequest(state, { reviewId, chunkId, requestId }, (request) => ({
        ...request,
        status: "done",
        reason: undefined,
        body,
      }));
    }
    case "RefactorProposed": {
      const { reviewId, chunkId, requestId, summary, patch } = event.payload;
      return withRequest(state, { reviewId, chunkId, requestId }, (request) => ({
        ...request,
        status: "done",
        reason: undefined,
        summary,
        patch,
      }));
    }
    case "stelis.ChatMessageReceived": {
      const { bot, chatId, messageId } = event.payload;
      if (bot !== BOT) return state;
      const waiting = [...(state.sessions.waiting[chatId] ?? []), messageId];
      return withSessions(state, { waiting: { ...state.sessions.waiting, [chatId]: waiting } });
    }
    case "stelis.RunStarted": {
      const { runType, runId, input } = event.payload;
      if (runType !== BOT_SESSION_RUN_TYPE) return state;
      return started(state, String(input["chatId"]), runId);
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      if (!Object.values(state.sessions.runOf).includes(runId)) return state;
      return ended(state, runId, event.type === "stelis.RunFailed" ? failure(data) : UNANSWERED);
    }
  }
}

export const reviewProjection = projection(ReviewEvent, {
  initial: () => initial,
  reduce: reviews,
});

function failure(data: Record<string, unknown>): string {
  if (typeof data["reason"] === "string") return data["reason"];
  if (typeof data["exitCode"] === "number")
    return `the session exited with code ${data["exitCode"]}`;
  return "the session failed";
}

function started(state: State, chatId: string, runId: string): State {
  const taken = state.sessions.waiting[chatId];
  if (!taken?.length) return state;
  const runOf = { ...state.sessions.runOf };
  for (const messageId of taken) runOf[messageId] = runId;
  let next = withSessions(state, { waiting: { ...state.sessions.waiting, [chatId]: [] }, runOf });
  for (const messageId of taken) {
    const key = next.sessions.requestOf[messageId];
    if (key) next = withRequest(next, key, (request) => settle(next, request));
  }
  return next;
}

function ended(state: State, runId: string, reason: string): State {
  let next = withSessions(state, { ended: { ...state.sessions.ended, [runId]: reason } });
  for (const [messageId, run] of Object.entries(next.sessions.runOf)) {
    const key = run === runId ? next.sessions.requestOf[messageId] : undefined;
    if (key) next = withRequest(next, key, (request) => settle(next, request));
  }
  return next;
}

function requested(
  state: State,
  payload: Omit<Request, "status"> & { reviewId: string; chunkId: string },
): State {
  const { reviewId, chunkId, ...request } = payload;
  const key = { reviewId, chunkId, requestId: request.requestId };
  const next = withSessions(state, {
    requestOf: { ...state.sessions.requestOf, [request.messageId]: key },
  });
  return withChunk(next, reviewId, chunkId, (chunk) => ({
    ...chunk,
    requests: [...chunk.requests, settle(next, { ...request, status: "requested" })],
  }));
}

function settle(state: State, request: Request): Request {
  if (request.status === "done") return request;
  const runId = state.sessions.runOf[request.messageId];
  if (runId === undefined) return request;
  const reason = state.sessions.ended[runId];
  return reason === undefined
    ? { ...request, runId, status: "running" }
    : { ...request, runId, status: "failed", reason };
}

function withSessions(state: State, sessions: Partial<Sessions>): State {
  return { ...state, sessions: { ...state.sessions, ...sessions } };
}

function withReview(state: State, reviewId: string, update: (review: Review) => Review): State {
  const review = state.reviews[reviewId];
  if (!review) return state;
  return { ...state, reviews: { ...state.reviews, [reviewId]: update(review) } };
}

function withChunk(
  state: State,
  reviewId: string,
  chunkId: string,
  update: (chunk: Chunk) => Chunk,
): State {
  if (!state.reviews[reviewId]?.chunks[chunkId]) return state;
  return withReview(state, reviewId, (review) => ({
    ...review,
    chunks: { ...review.chunks, [chunkId]: update(review.chunks[chunkId]!) },
  }));
}

function withRequest(
  state: State,
  { reviewId, chunkId, requestId }: { reviewId: string; chunkId: string; requestId: string },
  update: (request: Request) => Request,
): State {
  return withChunk(state, reviewId, chunkId, (chunk) => ({
    ...chunk,
    requests: chunk.requests.map((request) =>
      request.requestId === requestId ? update(request) : request,
    ),
  }));
}

export function latestRequest(chunk: Chunk): Request | undefined {
  return chunk.requests.at(-1);
}

export function findChunk(
  state: State,
  chunkId: string,
): { review: Review; chunk: Chunk } | undefined {
  for (const review of Object.values(state.reviews)) {
    const chunk = review.chunks[chunkId];
    if (chunk) return { review, chunk };
  }
  return undefined;
}
