import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  abortRebase,
  createIssue,
  deleteIssue,
  endTurn,
  implementIssue,
  mergeIssue,
  previewIssue,
  readRepository,
  resumeSession,
  startSessionHandler,
  writeIssue,
} from "./handlers/issues.ts";
import { merge } from "./workflows/merge.ts";
import { preview } from "./workflows/preview.ts";
import { advance, stage, turnEnded } from "./workflows/session.ts";
import { checkMerges, watchTrunk } from "./workflows/trunk.ts";
import { workshop } from "./project.config.ts";

export default {
  port: workshop.port,
  db: workshop.db,
  events,
  commands,
  handlers: [
    createIssue,
    writeIssue,
    implementIssue,
    startSessionHandler,
    resumeSession,
    abortRebase,
    previewIssue,
    mergeIssue,
    endTurn,
    deleteIssue,
    readRepository,
  ],
  workflows: [stage, advance, turnEnded, preview, merge, watchTrunk, checkMerges],
  ui: [{ port: workshop.uiPort, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
