import type { StelisConfig } from "stelisjs";
import { claudeTemplate, TOOLS } from "./bots/claude-template.ts";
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
  readDiff,
  readRepository,
  resumeSession,
  runStage,
  startImplementation,
  startSessionHandler,
  writeIssue,
} from "./handlers/issues.ts";
import { setSidebarOptions } from "./handlers/sidebar.ts";
import { merge } from "./workflows/merge.ts";
import { preview } from "./workflows/preview.ts";
import { commit, session, stage } from "./workflows/session.ts";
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
    startImplementation,
    startSessionHandler,
    resumeSession,
    runStage,
    abortRebase,
    previewIssue,
    mergeIssue,
    endTurn,
    deleteIssue,
    readRepository,
    readDiff,
    setSidebarOptions,
  ],
  workflows: { stage, commit, session, preview, merge, watchTrunk, checkMerges },
  dynamicBotTemplates: [claudeTemplate],
  mcp: { tools: TOOLS },
  ui: [{ port: workshop.uiPort, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
