import type { StelisConfig } from "stelisjs";
import { claudeTemplate, TOOLS } from "./bots/claude-template.ts";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  abortRebase,
  createIssue,
  deleteIssue,
  endTurn,
  mergeIssue,
  previewIssue,
  readDiff,
  readMergeCheck,
  readRepository,
  stopRuns,
  writeIssue,
} from "./handlers/issues.ts";
import { setSidebarOptions } from "./handlers/sidebar.ts";
import { merge } from "./workflows/merge.ts";
import { preview } from "./workflows/preview.ts";
import {
  commitIssue,
  continueRebase,
  implementIssue,
  rebaseIssue,
  resumeSession,
  runProjectCommand,
  setupWorktree,
  startSession,
} from "./workflows/step.ts";
import { watchTrunk } from "./workflows/trunk.ts";
import { workshop } from "./project.config.ts";

export default {
  port: workshop.port,
  db: workshop.db,
  events,
  commands,
  handlers: [
    createIssue,
    writeIssue,
    abortRebase,
    previewIssue,
    mergeIssue,
    endTurn,
    deleteIssue,
    readRepository,
    readDiff,
    readMergeCheck,
    stopRuns,
    setSidebarOptions,
  ],
  workflows: {
    setupWorktree,
    runProjectCommand,
    implementIssue,
    startSession,
    commitIssue,
    rebaseIssue,
    resumeSession,
    continueRebase,
    preview,
    merge,
    watchTrunk,
  },
  dynamicBotTemplates: [claudeTemplate],
  mcp: { tools: TOOLS },
  ui: [{ port: workshop.uiPort, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
