import type { StelisConfig } from "stelisjs";
import { claudeTemplate, TOOLS } from "./bots/claude-template.ts";
import { stelisBot } from "./bots/stelis.ts";
import { titleUpdater } from "./bots/titleUpdater.ts";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import createIssue from "./handlers/issues/createIssue.ts";
import deleteIssue from "./handlers/issues/deleteIssue.ts";
import mergeIssue from "./handlers/issues/mergeIssue.ts";
import previewIssue from "./handlers/issues/previewIssue.ts";
import writeIssue from "./handlers/issues/writeIssue.ts";
import getIssue from "./handlers/queries/getIssue.ts";
import readDiff from "./handlers/queries/readDiff.ts";
import readRepository from "./handlers/queries/readRepository.ts";
import recordTurnChanges from "./handlers/runs/recordTurnChanges.ts";
import stopRuns from "./handlers/runs/stopRuns.ts";
import setSidebarOptions from "./handlers/setSidebarOptions.ts";
import approveStage from "./handlers/steps/approveStage.ts";
import commitIssue from "./handlers/steps/commitIssue.ts";
import resumeSession from "./handlers/steps/resumeSession.ts";
import runProjectCommand from "./handlers/steps/runProjectCommand.ts";
import runAgentSession from "./handlers/steps/runAgentSession.ts";
import requestApproval from "./handlers/steps/requestApproval.ts";
import runStage from "./handlers/steps/runStage.ts";
import setupWorktree from "./handlers/steps/setupWorktree.ts";
import startSession from "./handlers/steps/startSession.ts";
import upsertPlan from "./handlers/steps/upsertPlan.ts";
import { startFirstStage, startNextStage } from "./process-managers/steps.ts";
import { titleEditedIssue, titleStartedIssue } from "./process-managers/titles.ts";
import { recordChangesAtTurnEnd } from "./process-managers/turns.ts";
import { workshop } from "./project.config.ts";
import { SESSION_TOOLS, sessionTypes } from "./sessions/sessionTypes.ts";

export default {
  port: workshop.port,
  db: workshop.db,
  events,
  commands,
  handlers: [
    createIssue,
    writeIssue,
    previewIssue,
    mergeIssue,
    deleteIssue,
    readRepository,
    readDiff,
    getIssue,
    recordTurnChanges,
    stopRuns,
    setSidebarOptions,
    setupWorktree,
    runProjectCommand,
    runAgentSession,
    runStage,
    requestApproval,
    startSession,
    commitIssue,
    approveStage,
    resumeSession,
    upsertPlan,
  ],
  processManagers: {
    startFirstStage,
    startNextStage,
    titleStartedIssue,
    titleEditedIssue,
    recordChangesAtTurnEnd,
  },
  bots: [stelisBot, titleUpdater],
  dynamicBotTemplates: [claudeTemplate],
  sessionTypes: Object.values(sessionTypes),
  mcp: { tools: [...TOOLS, ...SESSION_TOOLS, commands.DeleteIssue] },
  ui: [
    {
      port: workshop.uiPort,
      entrypoint: "./ui/workshop",
      statusBar: { background: "none", border: "none", versionOpacity: 0.5 },
    },
  ],
} satisfies StelisConfig;
