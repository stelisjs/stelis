// A task is an external work item: an input schema plus the events its outcomes
// emit. Nothing here runs — an agent session a human launched does the work and
// reports back through the CLI (`orchid claude`, `orchid ask`, `orchid success`).
//
// No task here declares an ask. Asking is the framework's own task, dispatched by
// `orchid ask` from inside the session; a prompt below only has to say that the
// command is there.
import { task } from "event-orchid";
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
// run in, so a session in the right repository picks up the right work. `prompt`
// and `context` are ordinary input fields: the per-task default keeps the prompt
// fixed while a dispatch can still override it.
const agentInput = (prompt: string) =>
  z.object({
    owner: z.string(),
    repo: z.string(),
    branch: z.string().optional(),
    prompt: z.string().default(prompt),
    context: z.string().optional(),
  });

// How every prompt below ends. `orchid ask` blocks until a human answers, and the
// session continues with its context intact.
const REPORTING =
  "If a decision only a human can make comes up, pose every open question in one " +
  "`orchid ask --task <id> --q <key>=\"<question>\"` call and use the answers. " +
  "Report the outcome with `orchid success --task <id> --data '{…}'`, or " +
  "`orchid fail --task <id> --data '{\"reason\": \"…\"}'` if it cannot be done.";

export const implementBranch = task({
  input: agentInput(
    "Implement the github issue named in `context` on a new branch off main. Read " +
      "the issue with `gh issue view`. Commit your work, then report the branch you " +
      `worked on as --data '{"branch": "…"}'. ${REPORTING}`,
  ),
  onSuccess: BranchImplemented,
  onFail: AgentSessionFailed,
});

export const rebase = task({
  input: agentInput(
    "Rebase the current branch onto main and resolve any conflicts. Report what you " +
      `did as --data '{"summary": "…"}'. ${REPORTING}`,
  ),
  onSuccess: BranchRebased,
  onFail: AgentSessionFailed,
});

export const lint = task({
  input: agentInput(
    "Run this project's linter and fix what it flags. Commit the fixes. If the " +
      "linter still fails, that is a real result: report it with `orchid fail` and " +
      `--data '{"reason": "…"}'. ${REPORTING}`,
  ),
  onSuccess: LintPassed,
  onFail: LintFailed,
});

export const test = task({
  input: agentInput(
    "Run this project's test suite. Fix what you can and commit it; a suite that " +
      "still fails is a real result, so report it with `orchid fail` and " +
      `--data '{"reason": "…"}'. ${REPORTING}`,
  ),
  onSuccess: TestsPassed,
  onFail: TestsFailed,
});
