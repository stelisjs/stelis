import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { StartIssue } from "../commands/commands.ts";
import { IssueStarted } from "../events/events.ts";
import type { StageName } from "../events/schema.ts";
import { factory, type Scenario } from "../factory.config.ts";
import { addWorktree } from "../git/git.ts";
import { readIssue } from "../utils/readIssue.ts";

function branchOf(
  issueNum: number,
  title: string,
): { branch: string; directory: string } {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
  const directory = slug ? `${issueNum}-${slug}` : `${issueNum}`;
  return { branch: `factory/${directory}`, directory };
}

export function stagesOf({ id, stages }: Scenario): StageName[] {
  const names = stages.map(({ name }) => name);
  const repeated = names.find((name, at) => names.indexOf(name) !== at);
  if (repeated !== undefined) {
    throw new Error(`Scenario "${id}" runs ${repeated} twice.`);
  }
  return names;
}

export default defineHandler({
  trigger: StartIssue,
  concurrency: { limit: 1, key: (command) => command.payload.issueNum },
  handler: async ({ payload }, ctx) => {
    const issue = await readIssue(ctx, payload.issueNum);
    const { issueNum } = issue;
    if (issue.stages.length > 0) {
      throw new Error(`Issue #${issueNum} has already started.`);
    }
    const scenario = factory.scenarios.find(
      ({ id }) => id === payload.scenario,
    );
    if (scenario === undefined) {
      throw new Error(`There is no scenario "${payload.scenario}".`);
    }
    const title = issue.title.trim();
    if (!title) {
      throw new Error("Give the issue a title before starting it.");
    }
    const { branch, directory } = branchOf(issueNum, title);
    const worktree = join(factory.worktreeRoot, directory);
    await addWorktree(factory.target, worktree, branch, factory.mainBranch);
    await ctx.emit(
      IssueStarted.create({
        issueNum,
        stages: stagesOf(scenario),
        branch,
        worktree,
      }),
    );
  },
});
