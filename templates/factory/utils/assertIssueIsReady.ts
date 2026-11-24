import { existsSync } from "node:fs";
import type { Issue } from "../projections/issues.ts";

export function assertIssueIsReady(
  issue: Issue,
  stepId: string,
): asserts issue is Issue & { worktree: string } {
  const { issueNum, worktree, steps } = issue;
  if (worktree === undefined) {
    throw new Error(`Issue #${issueNum} has not started.`);
  }
  if (issue.status === "merged") {
    throw new Error(`Issue #${issueNum} is merged.`);
  }
  const own = steps.findIndex((step) => step.stepId === stepId);
  const running = (own === -1 ? steps : steps.slice(0, own)).find(
    ({ status }) => status === "running",
  );
  if (running !== undefined) {
    throw new Error(`Issue #${issueNum} is still at ${running.stage}.`);
  }
  if (!existsSync(worktree)) {
    throw new Error(`The worktree ${worktree} is gone.`);
  }
}
