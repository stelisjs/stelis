// A task is an external work item: an input schema, the events its outcomes
// emit, and what a claim of it tells its worker. Nothing here runs — an agent
// session a human launched does the work and reports back through the CLI
// (`orchid claude`, `orchid ask`, `orchid success`).
//
// No task here declares an ask. Asking is the framework's own task, dispatched by
// `orchid ask` from inside the session; a prompt below only has to say that the
// command is there.
import { task, type TaskSnapshot } from "event-orchid";
import { z } from "zod";
import {
  AgentSessionFailed,
  BranchImplemented,
  BranchRebased,
  LintFailed,
  LintPassed,
  TestsFailed,
  TestsPassed,
} from "../events/events.ts";

// `owner`/`repo`/`branch` are what `orchid claim` infers from the checkout it is
// run in, so a session in the right repository picks up the right work.
const agentInput = z.object({
  owner: z.string(),
  repo: z.string(),
  branch: z.string().optional(),
  context: z.string().optional(),
});

type AgentTask = TaskSnapshot<z.output<typeof agentInput>>;

// Every prompt below: the work, the background this dispatch carried, and how to
// report back. Ordinary string building — the wording is all this project's.
function agentPrompt(work: string, { taskId, input }: AgentTask): string {
  return [
    work,
    input.context === undefined ? undefined : `Background for this one:\n${input.context}`,
    `You are working ${input.owner}/${input.repo}${input.branch ? ` on ${input.branch}` : ""}.`,
    "If a decision only a human can make comes up, pose every open question in one call:",
    `  orchid ask --task ${taskId} --q <key>="question"`,
    "It blocks until they answer, and the session continues with its context intact.",
  ]
    .filter((part) => part !== undefined)
    .join("\n\n");
}

export const implementBranch = task({
  input: agentInput,
  onSuccess: BranchImplemented,
  onFail: AgentSessionFailed,
  prompt: (t) =>
    agentPrompt(
      "Implement the github issue named in the background below on a new branch off " +
        "main. Read the issue with `gh issue view`. Commit your work, then report the " +
        `branch you worked on:\n  orchid success --task ${t.taskId} --data '{"branch": "…"}'`,
      t,
    ),
});

export const rebase = task({
  input: agentInput,
  onSuccess: BranchRebased,
  onFail: AgentSessionFailed,
  prompt: (t) =>
    agentPrompt(
      "Rebase the current branch onto main and resolve any conflicts. Report what " +
        `you did:\n  orchid success --task ${t.taskId} --data '{"summary": "…"}'`,
      t,
    ),
});

export const lint = task({
  input: agentInput,
  onSuccess: LintPassed,
  onFail: LintFailed,
  // A linter that still fails is a real result, not a broken session: it is
  // reported through `onFail`, which is what carries the branch onward.
  prompt: (t) =>
    agentPrompt(
      "Run this project's linter and fix what it flags. Commit the fixes.\n" +
        `  orchid success --task ${t.taskId} --data '{"summary": "…"}'\n` +
        "If the linter still fails, that is a real result — report it as one:\n" +
        `  orchid fail --task ${t.taskId} --data '{"reason": "…"}'`,
      t,
    ),
});

export const test = task({
  input: agentInput,
  onSuccess: TestsPassed,
  onFail: TestsFailed,
  prompt: (t) =>
    agentPrompt(
      "Run this project's test suite. Fix what you can and commit it.\n" +
        `  orchid success --task ${t.taskId} --data '{"summary": "…"}'\n` +
        "A suite that still fails is a real result — report it as one:\n" +
        `  orchid fail --task ${t.taskId} --data '{"reason": "…"}'`,
      t,
    ),
});
