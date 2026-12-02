import {
  channelHandlers,
  channelSnapshots,
  executeCliCommandHandler,
  local,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  threadWorkflows,
  type StelisConfig,
} from "stelisjs";
import { jobsChannel, searchesChannel } from "./bots/channels.ts";
import { jobWorkflow } from "./bots/workflows.ts";
import * as commands from "./commands/commands.ts";
import * as events from "./events/events.ts";
import addJobAd from "./handlers/addJobAd.ts";
import checkJobAd from "./handlers/checkJobAd.ts";
import deduplicate from "./handlers/deduplicate.ts";
import getJobAd from "./handlers/getJobAd.ts";
import getSearch from "./handlers/getSearch.ts";
import listJobAds from "./handlers/listJobAds.ts";
import listJobFiles from "./handlers/listJobFiles.ts";
import listScenarios from "./handlers/listScenarios.ts";
import listUncheckedJobAds from "./handlers/listUncheckedJobAds.ts";
import openJobThread from "./handlers/openJobThread.ts";
import readJobFile from "./handlers/readJobFile.ts";
import runSearch from "./handlers/runSearch.ts";
import saveSearch from "./handlers/saveSearch.ts";
import searchJobAds from "./handlers/searchJobAds.ts";
import setJobAdStatus from "./handlers/setJobAdStatus.ts";
import commitHandler from "./handlers/commit.ts";
import compileHandler from "./handlers/compile.ts";
import startWorkflow from "./handlers/startWorkflow.ts";
import stopWorkflow from "./handlers/stopWorkflow.ts";
import { bots } from "./job-search.config.ts";
import {
  deduplicateAfterSearch,
  openThreadOnShortlist,
  runSchedule,
} from "./process-managers/searches.ts";
import { jobAds } from "./projections/jobAds.ts";
import { jobSearchProjection } from "./projections/jobSearch.ts";
import { jobs } from "./read-models/jobs.ts";

const workflows = threadWorkflows([jobWorkflow]);

export default {
  api: local({
    db: process.env.JOB_SEARCH_DB,
    port: Number(process.env.JOB_SEARCH_PORT ?? 4254),
  }),
  events,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    ...workflows.handlers,
    addJobAd,
    checkJobAd,
    setJobAdStatus,
    searchJobAds,
    listUncheckedJobAds,
    listJobAds,
    getJobAd,
    getSearch,
    saveSearch,
    runSearch,
    deduplicate,
    openJobThread,
    listScenarios,
    startWorkflow,
    stopWorkflow,
    listJobFiles,
    readJobFile,
    compileHandler,
    commitHandler,
  ],
  processManagers: {
    runSchedule,
    deduplicateAfterSearch,
    openThreadOnShortlist,
    ...workflows.processManagers,
  },
  readModels: { jobs },
  cacheProjections: [jobSearchProjection, jobAds],
  bots: Object.values(bots),
  channels: [searchesChannel, jobsChannel],
  mcp: {
    tools: [
      commands.AddJobAd,
      commands.SearchJobAds,
      commands.ListUncheckedJobAds,
      commands.CheckJobAd,
      commands.GetJobAd,
      commands.GetSearch,
    ],
  },
  ui: [
    {
      port: Number(process.env.JOB_SEARCH_UI_PORT ?? 4256),
      entrypoint: "./ui/job-search",
      snapshots: { page: jobSearchProjection, ...channelSnapshots },
    },
    {
      port: Number(process.env.JOB_SEARCH_CHAT_UI_PORT ?? 4258),
      entrypoint: "./ui/chat",
      snapshots: channelSnapshots,
    },
  ],
} satisfies StelisConfig;
