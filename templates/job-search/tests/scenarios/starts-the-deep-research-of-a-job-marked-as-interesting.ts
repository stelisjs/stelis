import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { SetJobAdInterest } from "../../commands/commands.ts";
import { ad } from "../given.ts";
import { eventually, stageSessions, workflowOfJob } from "../sessions.ts";

export default {
  description:
    "starts the deep research of a job once it is marked as interesting",
  given: [ad(1), ad(2)],
  when: [
    SetJobAdInterest.create({ jobNum: 1, interested: true }),
    SetJobAdInterest.create({ jobNum: 2, interested: false }),
  ],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(stageSessions()).toHaveLength(1));
  expect(stageSessions()[0]).toMatchObject({
    workflowRunId: workflowOfJob(1)!.workflowRunId,
    stage: "Research",
  });
  expect(workflowOfJob(2)).toBeUndefined();
}
