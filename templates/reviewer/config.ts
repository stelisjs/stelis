import { homedir } from "node:os";
import { join } from "node:path";
import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { loadDiff } from "./workflows/load-diff.ts";
import { listRefs, openReview, readReviewPatch } from "./handlers/reviews.ts";
import { askAgent, createChunk, moveChunk, returnLines } from "./handlers/chunks.ts";
import { findDefinitions } from "./handlers/source.ts";
import { proposeRefactor, recordExplanation } from "./handlers/tools.ts";
import { agent } from "./bots/agent.ts";

export const reviewsDir = process.env["REVIEWS_DIR"] ?? join(homedir(), "reviews");

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  commands,
  workflows: [loadDiff],
  handlers: [
    openReview(reviewsDir),
    listRefs,
    readReviewPatch,
    findDefinitions,
    createChunk,
    moveChunk,
    returnLines,
    askAgent,
    recordExplanation,
    proposeRefactor,
  ],
  bots: [agent],
  mcp: { tools: [commands.RecordExplanation, commands.ProposeRefactor] },
  ui: [{ port: 1236, entrypoint: "./ui/reviewer" }],
} satisfies StelisConfig;
