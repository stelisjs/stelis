import { app, dispatch, state, type Scenario } from "stelisjs/testing";
import {
  CommandFailed,
  CommandHandled,
  ExecuteCliCommand,
  RunStageSession,
  StopWorkflow,
} from "stelisjs/events";
import { expect } from "vitest";
import { jobSearchProjection, statusOf } from "../../projections/jobSearch.ts";
import { ad, startApplication } from "../given.ts";
import {
  assistant,
  eventually,
  notices,
  reaching,
  workflowOfJob,
} from "../sessions.ts";

export const steps = assistant(reaching("tailor-cv"));

export default {
  description:
    "stopping while the assistant writes the CV and the application writer answers the form ends the workflow as stopped and both stage sessions quietly, runs neither compile nor commit and tells the assistant nothing",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(workflowOfJob(1)?.steps.slice(2)).toMatchObject([
      { stage: "WriteCv", status: "running" },
      { stage: "AnswerForm", status: "running" },
    ]),
  );
  await dispatch(StopWorkflow, {
    workflowRunId: workflowOfJob(1)!.workflowRunId,
  });
  expect(workflowOfJob(1)).toMatchObject({
    status: "failed",
    stopped: true,
    steps: [
      { stage: "AddJobWorktree", status: "succeeded" },
      { stage: "Research", status: "succeeded" },
      { stage: "WriteCv", status: "failed", stopped: true },
      { stage: "AnswerForm", status: "failed", stopped: true },
    ],
  });
  const search = state(jobSearchProjection);
  expect(statusOf(search, { jobNum: 1 })).toBe("idle");
  expect(app().log.some((entry) => ExecuteCliCommand.is(entry))).toBe(false);
  const ended = (def: typeof CommandHandled | typeof CommandFailed) =>
    app().log.filter(
      (entry) =>
        def.is(entry) && entry.payload.command === RunStageSession.name,
    ).length;
  await eventually(() => expect(ended(CommandHandled)).toBe(3));
  expect(ended(CommandFailed)).toBe(0);
  expect(notices()).toEqual([]);
}
