import {
  channelHandlers,
  channelSnapshots,
  executeCliCommandHandler,
  local,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import { ISSUE_ROUTER_TOOLS, issueRouter } from "./bots/issueRouter.ts";
import {
  PROJECT_MANAGER_TOOLS,
  projectManager,
} from "./bots/projectManager.ts";
import { issuesChannel } from "./channels/issues.ts";
import * as commands from "./commands/commands.ts";
import * as events from "./events/events.ts";
import approveSuggestedIssue from "./handlers/approveSuggestedIssue.ts";
import approveSuggestedUpdate from "./handlers/approveSuggestedUpdate.ts";
import createIssue from "./handlers/createIssue.ts";
import deleteIssue from "./handlers/deleteIssue.ts";
import getIssue from "./handlers/getIssue.ts";
import listIssues from "./handlers/listIssues.ts";
import listScenarios from "./handlers/listScenarios.ts";
import listTags from "./handlers/listTags.ts";
import openInVsCode from "./handlers/openInVsCode.ts";
import readDiff from "./handlers/readDiff.ts";
import readStepOutput from "./handlers/readStepOutput.ts";
import commitHandler from "./handlers/stages/commit.ts";
import formatHandler from "./handlers/stages/format.ts";
import implementHandler from "./handlers/stages/implement.ts";
import lintHandler from "./handlers/stages/lint.ts";
import mergeHandler from "./handlers/stages/merge.ts";
import planHandler from "./handlers/stages/plan.ts";
import reviewHandler from "./handlers/stages/review.ts";
import setupHandler from "./handlers/stages/setup.ts";
import simplifyHandler from "./handlers/stages/simplify.ts";
import testHandler from "./handlers/stages/test.ts";
import startIssue from "./handlers/startIssue.ts";
import suggestIssue from "./handlers/suggestIssue.ts";
import suggestIssueUpdate from "./handlers/suggestIssueUpdate.ts";
import tagIssue from "./handlers/tagIssue.ts";
import upsertPlan from "./handlers/upsertPlan.ts";
import writeIssue from "./handlers/writeIssue.ts";
import {
  postStageEntries,
  runFirstStage,
  runNextStage,
  setIssueDirectory,
} from "./process-managers/stages.ts";
import { issues } from "./projections/issues.ts";

export default {
  api: local({
    db: process.env.FACTORY_DB,
    port: Number(process.env.FACTORY_PORT ?? 4244),
  }),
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
    suggestIssue,
    suggestIssueUpdate,
    approveSuggestedIssue,
    approveSuggestedUpdate,
    tagIssue,
    startIssue,
    setupHandler,
    planHandler,
    implementHandler,
    simplifyHandler,
    reviewHandler,
    formatHandler,
    lintHandler,
    testHandler,
    commitHandler,
    mergeHandler,
    deleteIssue,
    openInVsCode,
    upsertPlan,
    getIssue,
    readStepOutput,
    readDiff,
    listScenarios,
    listIssues,
    listTags,
  ],
  processManagers: {
    runFirstStage,
    runNextStage,
    postStageEntries,
    setIssueDirectory,
  },
  cacheProjections: [issues],
  bots: [projectManager, issueRouter],
  channels: [issuesChannel],
  mcp: {
    tools: [
      ...new Set([...PROJECT_MANAGER_TOOLS, ...ISSUE_ROUTER_TOOLS]),
      commands.UpsertPlan,
    ],
  },
  ui: [
    {
      port: Number(process.env.FACTORY_UI_PORT ?? 4246),
      entrypoint: "./ui/factory",
      snapshots: { page: issues, ...channelSnapshots },
    },
    {
      port: Number(process.env.FACTORY_CHAT_UI_PORT ?? 4248),
      entrypoint: "./ui/chat",
      snapshots: channelSnapshots,
    },
  ],
} satisfies StelisConfig;
