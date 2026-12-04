import {
  BOT_SESSION_RUN_TYPE,
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  RunStarted,
} from "stelisjs/events";
import { app, state } from "stelisjs/testing";
import { vi } from "vitest";
import {
  jobSearchProjection,
  searchRunOf,
  workflowOf,
} from "../projections/jobSearch.ts";

export function workflowOfJob(jobNum: number) {
  const search = state(jobSearchProjection);
  return workflowOf(search, search.jobs[jobNum]);
}

export const sessionsOf = (bot: string) =>
  app()
    .log.filter(
      (entry) =>
        RunStarted.is(entry) &&
        entry.payload.runType === BOT_SESSION_RUN_TYPE &&
        entry.payload.tags["bot"] === bot,
    )
    .map((entry) => (RunStarted.is(entry) ? entry.payload.tags : {}));

export const systemMessages = () =>
  app()
    .log.filter((entry) => ChannelSystemMessagePosted.is(entry))
    .map((entry) =>
      ChannelSystemMessagePosted.is(entry) ? entry.payload : undefined,
    )
    .filter((payload) => payload !== undefined);

export const botMessages = (bot: string) =>
  app()
    .log.filter(
      (entry) => ChannelMessageSent.is(entry) && entry.payload.authorId === bot,
    )
    .map((entry) => (ChannelMessageSent.is(entry) ? entry.payload : undefined))
    .filter((payload) => payload !== undefined);

export const searchRun = () => searchRunOf(state(jobSearchProjection));

export const eventually = <T>(check: () => T) =>
  vi.waitFor(check, { timeout: 10_000 });
