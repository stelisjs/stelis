import { command } from "stelisjs/events";
import { z } from "zod";
import { Category, Mode, Part, Range, Refs } from "../events/schema.ts";

export const OpenReview = command(
  "OpenReview",
  z.object({ repo: z.string().min(1), mode: Mode, refs: Refs }),
);
export const ListRefs = command("ListRefs", z.object({ repo: z.string().min(1) }));
export const LoadDiff = command("LoadDiff", z.object({ reviewId: z.uuid() }));
export const ReadReviewPatch = command(
  "ReadReviewPatch",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), part: Part }),
);
export const CreateChunk = command(
  "CreateChunk",
  z.object({
    reviewId: z.uuid(),
    snapshotId: z.uuid(),
    category: Category,
    ranges: z.array(Range),
  }),
);
export const MoveChunk = command(
  "MoveChunk",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid(), category: Category }),
);
export const RequestExplanation = command(
  "RequestExplanation",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid() }),
);
export const ReadChunk = command(
  "ReadChunk",
  z.object({ chunkId: z.uuid().describe("The chunkId from the request.") }),
);
export const RecordExplanation = command(
  "RecordExplanation",
  z.object({
    chunkId: z.uuid(),
    requestId: z.uuid(),
    body: z
      .string()
      .min(1)
      .describe(
        "Markdown: what the lines do, why they are there as far as the code shows, and what a reviewer should check.",
      ),
  }),
);
export const ProposeRefactor = command(
  "ProposeRefactor",
  z.object({
    chunkId: z.uuid(),
    requestId: z.uuid(),
    summary: z.string().min(1).describe("One paragraph: what the refactor changes and why."),
    patch: z
      .string()
      .min(1)
      .describe("A unified diff against the current file contents, with a/ and b/ prefixes."),
  }),
);
