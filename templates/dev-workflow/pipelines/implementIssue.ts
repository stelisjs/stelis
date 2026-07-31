// The one thing that has to happen between "an issue is ready" and "there is a
// branch to finish": dispatch the task that implements it. An instance per issue,
// finished by whichever outcome the session reports.
//
// A dispatch has to come from somewhere, and a UI cannot make one — it emits
// events and completes tasks. So it is a pipeline, and this is the smallest one
// that does the job.
import { definePipeline, type PipelineSetup } from "event-orchid";
import { IssueReady } from "../events/events.ts";
import * as tasks from "../tasks/tasks.ts";

interface Context {
  owner: string;
  repo: string;
  number: number;
  title: string;
}

export const implementIssue = definePipeline({
  name: "implementIssue",
  trigger: IssueReady,
  input: (issue) => ({ ...issue.payload }),
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: {
        context: {} as Context,
        input: {} as Context,
        events: {} as { type: "BranchImplemented" } | { type: "AgentSessionFailed" },
      },
      actions: {
        // The task's input has no branch: the session picks the name and reports
        // it back, which is what makes its success the `finishBranch` trigger.
        dispatchImplement: ({ context, tasks }) =>
          tasks.implementBranch({
            owner: context.owner,
            repo: context.repo,
            context: `GitHub issue #${context.number}: ${context.title}`,
          }),
      },
    }).createMachine({
      id: "implementIssue",
      context: ({ input }) => input,
      initial: "implementing",
      states: {
        implementing: {
          entry: "dispatchImplement",
          on: { BranchImplemented: "done", AgentSessionFailed: "done" },
        },
        done: { type: "final" },
      },
    }),
});
