import { event } from "stelisjs/events";
import { z } from "zod";
import { Category, Mode, PartSnapshot, Range, Refs, RequestKind } from "./schema.ts";

export const ReviewOpened = event(
  "ReviewOpened",
  z.object({
    reviewId: z.uuid(),
    repo: z.string().min(1),
    mode: Mode,
    refs: Refs,
    openedAt: z.iso.datetime(),
  }),
);
export const DiffLoaded = event(
  "DiffLoaded",
  z.object({
    reviewId: z.uuid(),
    snapshotId: z.uuid(),
    loadedAt: z.iso.datetime(),
    parts: z.array(PartSnapshot).min(1),
  }),
);
export const DiffLoadFailed = event(
  "DiffLoadFailed",
  z.object({ reviewId: z.uuid(), reason: z.string() }),
);
export const ChunkCreated = event(
  "ChunkCreated",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    snapshotId: z.uuid(),
    category: Category,
    ranges: z.array(Range).min(1),
  }),
);
export const ChunkMoved = event(
  "ChunkMoved",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid(), category: Category }),
);
export const ExplanationRequested = event(
  "ExplanationRequested",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    kind: RequestKind,
    chatId: z.string().min(1),
    messageId: z.string().min(1),
  }),
);
export const ExplanationRecorded = event(
  "ExplanationRecorded",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    body: z.string().min(1),
  }),
);
export const RefactorProposed = event(
  "RefactorProposed",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    summary: z.string().min(1),
    patch: z.string().min(1),
  }),
);
