import { existsSync } from "node:fs";
import type { StepTags, WorkflowContext } from "stelisjs";
import { EndTurn } from "../commands/commands.ts";
import type { Issue } from "../events/projection.ts";
import { workshop } from "../project.config.ts";
import { claude } from "../workshop.ts";

export function worktreeOf(issue: Issue): string {
  if (!issue.worktree) throw new Error("The issue has no worktree yet.");
  if (!existsSync(issue.worktree)) throw new Error(`The worktree ${issue.worktree} is gone.`);
  return issue.worktree;
}

export function checkIfIssueIsReady(issue: Issue): void {
  if (issue.status === "new") throw new Error("The issue is not started yet.");
  if (issue.status === "merged") throw new Error("The issue is merged.");
}

export function checkIfWorktreeIsReady(issue: Issue): void {
  worktreeOf(issue);
}

export interface AgentRun {
  flags: string[];
  tags: StepTags;
  prompt?: string;
  resume?: string;
}

export interface AgentEnd {
  outcome: "done" | "failed" | "stopped";
  message?: string;
}

export async function runAgent(
  ctx: WorkflowContext,
  issue: Issue,
  { flags, tags, prompt, resume }: AgentRun,
): Promise<AgentEnd> {
  const args = prompt === undefined ? [] : [prompt];
  const run = await ctx.execute({
    cwd: worktreeOf(issue),
    tags,
    command: ({ runId }) =>
      claude(
        workshop.url,
        runId,
        ...flags,
        ...(resume ? ["--resume", resume] : ["--session-id", runId]),
        ...args,
      ),
    endOn: EndTurn,
  });
  if (run.status === "succeeded")
    return { outcome: "done", message: run.entry?.payload.last_assistant_message };
  if (run.exitCode === undefined) return { outcome: "stopped" };
  return { outcome: run.exitCode === 0 ? "done" : "failed" };
}
