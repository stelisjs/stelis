import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { StartApplication } from "../../commands/commands.ts";
import { ad, startApplication } from "../given.ts";
import {
  askedFor,
  assistant,
  eventually,
  reaching,
  workflowOfJob,
} from "../sessions.ts";

let compiles = false;

export const steps = assistant(
  reaching("tailor-cv", (session) => session.finish("Wrote the CV.")),
  (step) =>
    compiles || !step.command.startsWith("typst compile")
      ? { exitCode: 0, output: "" }
      : { exitCode: 1, output: "error: unknown variable: skils" },
);

export default {
  description:
    "continues the application of a job from the stage that failed, which runs neither the parts before it nor the stages before it again, and starts the form answers that were stopped with it again",
  given: [ad(1)],
  when: [startApplication(1)],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() => expect(workflowOfJob(1)?.status).toBe("failed"));
  const failed = workflowOfJob(1)!;

  compiles = true;
  await dispatch(StartApplication, {
    jobNum: 1,
    from: { part: "tailor-cv", stage: "Compile" },
  });

  await eventually(() =>
    expect(workflowOfJob(1)).toMatchObject({
      workflowRunId: expect.not.stringMatching(failed.workflowRunId),
      status: "running",
      done: ["worktree", "research-job", "tailor-cv"],
      steps: [
        { stage: "Compile", status: "succeeded" },
        { stage: "AnswerForm", status: "running" },
        { stage: "Commit", status: "succeeded" },
      ],
    }),
  );
  expect(askedFor("research-job")).toHaveLength(1);
  expect(askedFor("tailor-cv")).toHaveLength(1);
  expect(askedFor("answer-form")).toHaveLength(2);
}
