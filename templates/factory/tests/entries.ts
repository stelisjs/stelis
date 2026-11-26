import { expect } from "vitest";
import type { StageEntry, StageName } from "../events/schema.ts";
import { threadOf } from "./given.ts";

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

export const ran = (
  issueNum: number,
  stage: StageName,
  outcome: Exclude<StageEntry["status"], "started">,
  ended = `${stage} ${outcome}`,
) => [
  entry(issueNum, stage, "started", `${stage} started`),
  entry(issueNum, stage, outcome, ended),
];
