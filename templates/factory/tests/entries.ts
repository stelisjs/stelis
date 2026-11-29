import { chatProjection } from "stelisjs";
import type { ChatEntry } from "stelisjs/react";
import { state } from "stelisjs/testing";
import { expect } from "vitest";
import type { StageEntry, StageName } from "../events/schema.ts";
import { threadOf } from "./given.ts";
import { channelId } from "./sessions.ts";

const entry = (
  issueNum: number,
  stage: StageName,
  status: StageEntry["status"],
  text: string,
) => ({
  from: "system",
  text,
  threadId: threadOf(issueNum).threadId,
  data: { issueNum, stepId: expect.any(String), stage, status },
});

export const began = (issueNum: number, stage: StageName) => [
  entry(issueNum, stage, "started", `${stage} started`),
];

export const ran = (
  issueNum: number,
  stage: StageName,
  outcome: Exclude<StageEntry["status"], "started">,
  ended = `${stage} ${outcome}`,
) => [...began(issueNum, stage), entry(issueNum, stage, outcome, ended)];

export const chatEntries = (): ChatEntry[] =>
  state(chatProjection).chats[channelId]!;

export const withoutSteps = (entries: readonly ChatEntry[]) =>
  entries.filter(({ step }) => step === undefined);

export const stepStatusesIn = (issueNum: number) =>
  chatEntries().flatMap(({ step, threadId }) =>
    step === undefined || threadId !== threadOf(issueNum).threadId
      ? []
      : [step.status],
  );
