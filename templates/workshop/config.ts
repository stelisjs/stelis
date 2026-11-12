import type { StelisConfig } from "stelisjs";
import { claudeTemplate, TOOLS } from "./bots/claude-template.ts";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import checkTrunk from "./handlers/checkTrunk.ts";
import abortRebase from "./handlers/issues/abortRebase.ts";
import createIssue from "./handlers/issues/createIssue.ts";
import deleteIssue from "./handlers/issues/deleteIssue.ts";
import mergeIssue from "./handlers/issues/mergeIssue.ts";
import previewIssue from "./handlers/issues/previewIssue.ts";
import writeIssue from "./handlers/issues/writeIssue.ts";
import readDiff from "./handlers/queries/readDiff.ts";
import readMergeCheck from "./handlers/queries/readMergeCheck.ts";
import readRepository from "./handlers/queries/readRepository.ts";
import endTurn from "./handlers/runs/endTurn.ts";
import stopRuns from "./handlers/runs/stopRuns.ts";
import setSidebarOptions from "./handlers/setSidebarOptions.ts";
import commitIssue from "./handlers/steps/commitIssue.ts";
import continueRebase from "./handlers/steps/continueRebase.ts";
import implementIssue from "./handlers/steps/implementIssue.ts";
import rebaseIssue from "./handlers/steps/rebaseIssue.ts";
import resumeSession from "./handlers/steps/resumeSession.ts";
import runProjectCommand from "./handlers/steps/runProjectCommand.ts";
import setupWorktree from "./handlers/steps/setupWorktree.ts";
import startSession from "./handlers/steps/startSession.ts";
import { startNextStep } from "./process-managers/steps.ts";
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
    deleteIssue,
    readRepository,
    readDiff,
    readMergeCheck,
    endTurn,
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
  processManagers: { startNextStep, watchTrunk },
  dynamicBotTemplates: [claudeTemplate],
  mcp: { tools: TOOLS },
  ui: [
    {
      port: workshop.uiPort,
      entrypoint: "./ui/workshop",
      statusBar: { background: "none", border: "none", versionOpacity: 0.5 },
    },
  ],
} satisfies StelisConfig;
