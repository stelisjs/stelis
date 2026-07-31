// Everything between a finished branch and a reviewable one: rebase, lint, test,
// each an external task, in sequence. One instance per `BranchImplemented`.
//
// There is no state for "waiting on a human". An ask is a task the session raises
// against the task it is working, so the asking task stays running and this
// machine simply stays in its state until the outcome arrives — the dashboard and
// the issues UI show the open question from the task fold.
import { definePipeline, type PipelineSetup } from "event-orchid";
import { BranchImplemented, PipelineFailed, ReadyForReview } from "../events/events.ts";
import * as tasks from "../tasks/tasks.ts";

interface Context {
  owner: string;
  repo: string;
  branch: string;
}

export const finishBranch = definePipeline({
  name: "finishBranch",
  trigger: BranchImplemented,
  input: (implemented) => ({ ...implemented.payload }),
  // Annotating `setup` with the project's tasks is what types the `tasks.…` calls
  // below against each task's input schema.
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: {
        context: {} as Context,
        input: {} as Context,
        events: {} as
          | { type: "BranchRebased" }
          | { type: "LintPassed" }
          | { type: "LintFailed" }
          | { type: "TestsPassed" }
          | { type: "TestsFailed" }
          | { type: "AgentSessionFailed" },
      },
      actions: {
        // The injected `tasks` is `config.tasks` re-bound to this instance's
        // scope, so pipelineId/correlationId/origin/causationId are stamped for
        // you and the outcome finds its way back here.
        dispatchRebase: ({ context, tasks }) => tasks.rebase(context),
        dispatchLint: ({ context, tasks }) => tasks.lint(context),
        dispatchTest: ({ context, tasks }) => tasks.test(context),
        // `emit` is the same scope: an event this machine announces itself,
        // carrying the story of the issue that started it.
        announceReadyForReview: ({ context, emit }) => emit(ReadyForReview.create(context)),
        notifyFailed: ({ context, event, emit }) =>
          emit(PipelineFailed.create({ ...context, failedOn: event.type })),
      },
    }).createMachine({
      id: "finishBranch",
      context: ({ input }) => input,
      initial: "rebasing",
      states: {
        rebasing: {
          entry: "dispatchRebase",
          on: { BranchRebased: "linting", AgentSessionFailed: "failed" },
        },
        linting: {
          entry: "dispatchLint",
          on: { LintPassed: "testing", LintFailed: "failed" },
        },
        testing: {
          entry: "dispatchTest",
          on: { TestsPassed: "done", TestsFailed: "failed" },
        },
        done: { type: "final", entry: "announceReadyForReview" },
        failed: { type: "final", entry: "notifyFailed" },
      },
    }),
});
