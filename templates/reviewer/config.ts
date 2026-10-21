import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { loadDiff } from "./workflows/load-diff.ts";
import {
  checkPullRequest,
  listRefs,
  openReview,
  readReviewPatch,
  reviewsDir,
} from "./handlers/reviews.ts";
import { askAgent, createChunk, moveChunk, returnLines } from "./handlers/chunks.ts";
import { findDefinitions } from "./handlers/source.ts";
import {
  addGuideStep,
  createGuide,
  finishGuide,
  listReviews,
  readGuideDiff,
  requestGuide,
} from "./handlers/guide.ts";
import { proposeRefactor, recordExplanation } from "./handlers/tools.ts";
import { agent } from "./bots/agent.ts";
import { guide } from "./bots/guide.ts";

export { reviewsDir };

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
    checkPullRequest,
    findDefinitions,
    createChunk,
    moveChunk,
    returnLines,
    askAgent,
    recordExplanation,
    proposeRefactor,
    requestGuide,
    listReviews,
    createGuide,
    readGuideDiff,
    addGuideStep,
    finishGuide,
  ],
  bots: [agent, guide],
  mcp: {
    tools: [
      commands.RecordExplanation,
      commands.ProposeRefactor,
      commands.ListReviews,
      commands.CreateGuide,
      commands.ReadGuideDiff,
      commands.AddGuideStep,
      commands.FinishGuide,
    ],
  },
  ui: [{ port: 1236, entrypoint: "./ui/reviewer" }],
} satisfies StelisConfig;
