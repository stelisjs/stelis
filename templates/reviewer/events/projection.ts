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
  BreakpointAdded,
  ChunkCreated,
  ChunkMoved,
  DiffLoaded,
  DiffLoadFailed,
  ExplanationRecorded,
  GuideCreated,
  GuideFinished,
  GuideRequested,
  GuidesOutdated,
  LinesReturned,
  PullRequestRead,
  RefactorProposed,
  ReviewOpened,
} from "./events.ts";
import {
  BOT,
  DEBUGGER_BOT,
  type Breakpoint,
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
  GuideRequested,
  GuideCreated,
  BreakpointAdded,
  GuideFinished,
  GuidesOutdated,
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
export interface GuideStep {
  title: string;
  body: string;
  breakpoint: Breakpoint;
}
export interface Guide {
  guideId: string;
  snapshotId: string;
  title: string;
  scenario: string;
  status: RequestStatus;
  chatId: string;
  createdAt: string;
  runId: string;
  reason?: string;
  outdated?: boolean;
  steps: GuideStep[];
}
export interface GuideRequest {
  requestId: string;
  status: RequestStatus;
  chatId: string;
  messageId: string;
  instructions?: string;
  requestedAt: string;
  runId?: string;
  reason?: string;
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
  guides: Record<string, Guide>;
  guideRequests: GuideRequest[];
}
interface Sessions {
  waiting: Record<string, string[]>;
  runOf: Record<string, string>;
  ended: Record<string, { failure?: string }>;
  requestOf: Record<string, { reviewId: string; chunkId: string; requestId: string }>;
  guideOf: Record<string, { reviewId: string; requestId: string }>;
}
export interface State {
  reviews: Record<string, Review>;
  sessions: Sessions;
}
export const initial: State = {
  reviews: {},
  sessions: { waiting: {}, runOf: {}, ended: {}, requestOf: {}, guideOf: {} },
};

export const UNANSWERED = "the session ended without recording an answer";
export const UNFINISHED = "the session ended without finishing the guide";
export const NO_GUIDE = "the session ended without creating a guide";

export function reviews(state: State, event: ReviewEvent): State {
  switch (event.type) {
    case "ReviewOpened": {
      const { reviewId, ...review } = event.payload;
      return {
        ...state,
        reviews: {
          ...state.reviews,
          [reviewId]: { reviewId, ...review, chunks: {}, guides: {}, guideRequests: [] },
        },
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
        if (!chunk) {
          return review;
        }
        const left = withoutLines(chunk.ranges, ranges);
        const chunks = { ...review.chunks, [chunkId]: { ...chunk, ranges: left } };
        if (!left.length) {
          delete chunks[chunkId];
        }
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
    case "GuideRequested": {
      const { reviewId, ...request } = event.payload;
      const next = withSessions(state, {
        guideOf: {
          ...state.sessions.guideOf,
          [request.messageId]: { reviewId, requestId: request.requestId },
        },
      });
      return withReview(next, reviewId, (review) => ({
        ...review,
        guideRequests: [
          ...review.guideRequests,
          settleGuideRequest(next, reviewId, { ...request, status: "requested" }),
        ],
      }));
    }
    case "GuideCreated": {
      const { reviewId, ...guide } = event.payload;
      return withReview(state, reviewId, (review) => ({
        ...review,
        guides: {
          ...review.guides,
          [guide.guideId]: settle(state, { ...guide, status: "requested", steps: [] }, UNFINISHED),
        },
      }));
    }
    case "BreakpointAdded": {
      const { reviewId, guideId, ...step } = event.payload;
      return withGuide(state, { reviewId, guideId }, (guide) => ({
        ...guide,
        steps: [...guide.steps, step],
      }));
    }
    case "GuideFinished":
      return withGuide(state, event.payload, (guide) => ({
        ...guide,
        status: "done",
        reason: undefined,
      }));
    case "GuidesOutdated": {
      const { reviewId, guideIds } = event.payload;
      return guideIds.reduce(
        (next, guideId) =>
          withGuide(next, { reviewId, guideId }, (guide) => ({ ...guide, outdated: true })),
        state,
      );
    }
    case "stelis.ChatMessageReceived": {
      const { bot, chatId, messageId } = event.payload;
      if (bot !== BOT && bot !== DEBUGGER_BOT) {
        return state;
      }
      const waiting = [...(state.sessions.waiting[chatId] ?? []), messageId];
      return withSessions(state, { waiting: { ...state.sessions.waiting, [chatId]: waiting } });
    }
    case "stelis.RunStarted": {
      const { runType, runId, tags } = event.payload;
      if (runType !== BOT_SESSION_RUN_TYPE) {
        return state;
      }
      return started(state, String(tags["chatId"]), runId);
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      if (!Object.values(state.sessions.runOf).includes(runId)) {
        return state;
      }
      return ended(state, runId, event.type === "stelis.RunFailed" ? failure(data) : undefined);
    }
  }
}

export const reviewProjection = projection(ReviewEvent, {
  initial: () => initial,
  reduce: reviews,
});

function failure(data: Record<string, unknown>): string {
  if (typeof data["reason"] === "string") {
    return data["reason"];
  }
  if (typeof data["exitCode"] === "number") {
    return `the session exited with code ${data["exitCode"]}`;
  }
  return "the session failed";
}

function started(state: State, chatId: string, runId: string): State {
  const taken = state.sessions.waiting[chatId];
  if (!taken?.length) {
    return state;
  }
  const runOf = { ...state.sessions.runOf };
  for (const messageId of taken) {
    runOf[messageId] = runId;
  }
  const next = withSessions(state, {
    waiting: { ...state.sessions.waiting, [chatId]: [] },
    runOf,
  });
  return settleMessages(next, taken);
}

function ended(state: State, runId: string, failure: string | undefined): State {
  const next = withSessions(state, { ended: { ...state.sessions.ended, [runId]: { failure } } });
  const taken = Object.entries(next.sessions.runOf)
    .filter(([, run]) => run === runId)
    .map(([messageId]) => messageId);
  let settled = next;
  for (const { reviewId, guides } of Object.values(next.reviews)) {
    for (const { guideId } of Object.values(guides).filter((guide) => guide.runId === runId)) {
      settled = withGuide(settled, { reviewId, guideId }, (found) =>
        settle(settled, found, UNFINISHED),
      );
    }
  }
  return settleMessages(settled, taken);
}

function settleMessages(state: State, messageIds: readonly string[]): State {
  let next = state;
  for (const messageId of messageIds) {
    const request = next.sessions.requestOf[messageId];
    if (request) {
      next = withRequest(next, request, (found) => settle(next, found, UNANSWERED));
    }
    const guide = next.sessions.guideOf[messageId];
    if (guide) {
      next = withGuideRequest(next, guide, (found) =>
        settleGuideRequest(next, guide.reviewId, found),
      );
    }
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
    requests: [...chunk.requests, settle(next, { ...request, status: "requested" }, UNANSWERED)],
  }));
}

function settle<Asked extends Request | Guide | GuideRequest>(
  state: State,
  asked: Asked,
  unanswered: string,
): Asked {
  if (asked.status === "done") {
    return asked;
  }
  const runId =
    asked.runId ?? ("messageId" in asked ? state.sessions.runOf[asked.messageId] : undefined);
  if (runId === undefined) {
    return asked;
  }
  const end = state.sessions.ended[runId];
  return end === undefined
    ? { ...asked, runId, status: "running" }
    : { ...asked, runId, status: "failed", reason: end.failure ?? unanswered };
}

function settleGuideRequest(state: State, reviewId: string, request: GuideRequest): GuideRequest {
  const runId = request.runId ?? state.sessions.runOf[request.messageId];
  const end = runId === undefined ? undefined : state.sessions.ended[runId];
  const guides = Object.values(state.reviews[reviewId]?.guides ?? {});
  return end && end.failure === undefined && guides.some((guide) => guide.runId === runId)
    ? { ...request, runId, status: "done", reason: undefined }
    : settle(state, request, NO_GUIDE);
}

function withSessions(state: State, sessions: Partial<Sessions>): State {
  return { ...state, sessions: { ...state.sessions, ...sessions } };
}

function withReview(state: State, reviewId: string, update: (review: Review) => Review): State {
  const review = state.reviews[reviewId];
  if (!review) {
    return state;
  }
  return { ...state, reviews: { ...state.reviews, [reviewId]: update(review) } };
}

function withChunk(
  state: State,
  reviewId: string,
  chunkId: string,
  update: (chunk: Chunk) => Chunk,
): State {
  if (!state.reviews[reviewId]?.chunks[chunkId]) {
    return state;
  }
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

function withGuide(
  state: State,
  { reviewId, guideId }: { reviewId: string; guideId: string },
  update: (guide: Guide) => Guide,
): State {
  const guide = state.reviews[reviewId]?.guides[guideId];
  if (!guide) {
    return state;
  }
  return withReview(state, reviewId, (review) => ({
    ...review,
    guides: { ...review.guides, [guideId]: update(guide) },
  }));
}

function withGuideRequest(
  state: State,
  { reviewId, requestId }: { reviewId: string; requestId: string },
  update: (request: GuideRequest) => GuideRequest,
): State {
  return withReview(state, reviewId, (review) => ({
    ...review,
    guideRequests: review.guideRequests.map((request) =>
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
    if (chunk) {
      return { review, chunk };
    }
  }
  return undefined;
}

export function findGuide(
  state: State,
  guideId: string,
): { review: Review; guide: Guide } | undefined {
  for (const review of Object.values(state.reviews)) {
    const guide = review.guides[guideId];
    if (guide) {
      return { review, guide };
    }
  }
  return undefined;
}
