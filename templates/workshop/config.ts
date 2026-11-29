import {
  channelSnapshots,
  local,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";
import { claudeTemplate, TOOLS } from "./bots/claude-template.ts";
import { stelisBot } from "./bots/stelis.ts";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import addIssueDependency from "./handlers/issues/addIssueDependency.ts";
import createIssue from "./handlers/issues/createIssue.ts";
import deleteIssue from "./handlers/issues/deleteIssue.ts";
import duplicateIssue from "./handlers/issues/duplicateIssue.ts";
import markIssueDone from "./handlers/issues/markIssueDone.ts";
import mergeIssue from "./handlers/issues/mergeIssue.ts";
import previewIssue from "./handlers/issues/previewIssue.ts";
import removeIssueDependency from "./handlers/issues/removeIssueDependency.ts";
import updateIssueTitle from "./handlers/issues/updateIssueTitle.ts";
import writeIssue from "./handlers/issues/writeIssue.ts";
import writeIssueTitle from "./handlers/issues/writeIssueTitle.ts";
import getIssue from "./handlers/queries/getIssue.ts";
import readIssue from "./handlers/queries/readIssue.ts";
import getSlides from "./handlers/queries/getSlides.ts";
import readDiff from "./handlers/queries/readDiff.ts";
import readRepository from "./handlers/queries/readRepository.ts";
import readScreenshot from "./handlers/queries/readScreenshot.ts";
import readScreenshots from "./handlers/queries/readScreenshots.ts";
import recordTurnChanges from "./handlers/runs/recordTurnChanges.ts";
import stopRuns from "./handlers/runs/stopRuns.ts";
import setSidebarOptions from "./handlers/setSidebarOptions.ts";
import approveStage from "./handlers/steps/approveStage.ts";
import commitIssue from "./handlers/steps/commitIssue.ts";
import recordScreenshots from "./handlers/steps/recordScreenshots.ts";
import runProjectCommand from "./handlers/steps/runProjectCommand.ts";
import runIssueSession from "./handlers/steps/runIssueSession.ts";
import requestApproval from "./handlers/steps/requestApproval.ts";
import runStage from "./handlers/steps/runStage.ts";
import setupWorktree from "./handlers/steps/setupWorktree.ts";
import upsertPlan from "./handlers/steps/upsertPlan.ts";
import upsertMarkdown from "./handlers/markdown/upsertMarkdown.ts";
import addSlide from "./handlers/sketch/addSlide.ts";
import deleteSlide from "./handlers/sketch/deleteSlide.ts";
import updateSlide from "./handlers/sketch/updateSlide.ts";
import { startFirstStage, startNextStage } from "./process-managers/steps.ts";
import {
  titleEditedIssue,
  titleStartedIssue,
} from "./process-managers/titles.ts";
import { recordChangesAtTurnEnd } from "./process-managers/turns.ts";
import { issueList } from "./projections/issueListProjection.ts";
import { page } from "./projections/pageProjection.ts";
import { workshop } from "./project.config.ts";
import {
  MARKDOWN_TOOLS,
  SESSION_TOOLS,
  SKETCH_TOOLS,
  sessionTypes,
  titleSession,
} from "./sessions/sessionTypes.ts";

export default {
  api: local({ db: workshop.db, port: workshop.port }),
  events,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    createIssue,
    writeIssue,
    writeIssueTitle,
    addIssueDependency,
    removeIssueDependency,
    updateIssueTitle,
    previewIssue,
    mergeIssue,
    markIssueDone,
    duplicateIssue,
    deleteIssue,
    readRepository,
    readDiff,
    readScreenshots,
    readScreenshot,
    getIssue,
    readIssue,
    getSlides,
    recordTurnChanges,
    stopRuns,
    setSidebarOptions,
    setupWorktree,
    runProjectCommand,
    runIssueSession,
    runStage,
    requestApproval,
    commitIssue,
    recordScreenshots,
    approveStage,
    upsertPlan,
    upsertMarkdown,
    addSlide,
    updateSlide,
    deleteSlide,
  ],
  processManagers: {
    startFirstStage,
    startNextStage,
    titleStartedIssue,
    titleEditedIssue,
    recordChangesAtTurnEnd,
  },
  cacheProjections: [issueList],
  bots: [stelisBot],
  dynamicBotTemplates: [claudeTemplate],
  sessionTypes: [...Object.values(sessionTypes), titleSession],
  mcp: {
    tools: [
      ...TOOLS,
      ...SESSION_TOOLS,
      ...SKETCH_TOOLS,
      ...MARKDOWN_TOOLS,
      commands.WriteIssueTitle,
      commands.AddIssueDependency,
      commands.RemoveIssueDependency,
      commands.DeleteIssue,
    ],
  },
  ui: [
    {
      port: workshop.uiPort,
      entrypoint: "./ui/workshop",
      snapshots: { page, ...channelSnapshots },
      statusBar: { background: "none", border: "none", versionOpacity: 0.5 },
    },
  ],
} satisfies StelisConfig;
