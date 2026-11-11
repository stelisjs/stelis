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
import {
  commitIssue,
  continueRebase,
  implementIssue,
  rebaseIssue,
  resumeSession,
  runProjectCommand,
  setupWorktree,
  startSession,
} from "./handlers/steps.ts";
import { checkTrunk } from "./handlers/trunk.ts";
import { watchTrunk } from "./process-managers/trunk.ts";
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
    setupWorktree,
    runProjectCommand,
    implementIssue,
    startSession,
    commitIssue,
    rebaseIssue,
    resumeSession,
    continueRebase,
    checkTrunk,
  ],
  processManagers: { watchTrunk },
  dynamicBotTemplates: [claudeTemplate],
  mcp: { tools: TOOLS },
  ui: [{ port: workshop.uiPort, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
