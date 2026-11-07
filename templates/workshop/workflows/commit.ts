import { defineWorkflow } from "stelisjs";
import { ReopenWithPrompt } from "../commands/commands.ts";
import {
  CommitRejected,
  CommitRunStarted,
  CommitStarted,
  IssueCommitted,
  TurnEnded,
} from "../events/events.ts";
import { findIssue, openClaude, issues } from "../events/projection.ts";
import { git, isClean, revParse } from "../git/git.ts";
import {
  claude,
  claudeFlags,
  commitPrompt,
  issueText,
  rejectedCommitPrompt,
  type Workshop,
} from "../workshop.ts";

export const recommit = defineWorkflow({
  name: "recommit",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit }) => {
    const issue = Object.values((await fold(issues)).issues).find(
      (issue) =>
        issue.status === "implemented" &&
        issue.sessionId === payload.sessionId &&
        issue.commit?.rejected !== undefined &&
        openClaude(issue) !== undefined,
    );
    if (issue)
      await emit(
        CommitStarted.create({ issueNum: issue.issueNum, startedAt: new Date().toISOString() }),
      );
  },
});

export const commit = (workshop: Workshop) =>
  defineWorkflow({
    name: "commit",
    trigger: CommitStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, { fold, execute, emit }) => {
      const issue = findIssue(await fold(issues), payload.issueNum);
      const { issueNum, worktree = "", claude: options = {} } = issue;
      await execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await git(worktree, ["add", "-A"]);
          await emit(CommitRunStarted.create({ issueNum, runId, sessionId: runId }));
          return claude(
            workshop.url,
            ...claudeFlags({ ...options, model: "sonnet" }),
            "--session-id",
            runId,
            commitPrompt(issueText(issue), workshop.mainBranch),
          );
        },
      });
    },
  });

export const committed = defineWorkflow({
  name: "committed",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit, send, runs }) => {
    const issue = Object.values((await fold(issues)).issues).find(
      (issue) => issue.status === "committing" && issue.commit?.sessionId === payload.sessionId,
    );
    const runId = openClaude(issue?.commit);
    if (!issue?.worktree || !runId) return;
    const { issueNum, worktree } = issue;
    if (await isClean(worktree)) {
      const sha = await revParse(worktree, "HEAD");
      await emit(IssueCommitted.create({ issueNum, sha, committedAt: new Date().toISOString() }));
      await runs.fail(runId, { reason: "The work is committed." });
      return;
    }
    const output =
      payload.message ?? "Claude ended its turn with uncommitted changes in the worktree.";
    await runs.fail(runId, { reason: "The commit failed." });
    await emit(CommitRejected.create({ issueNum, output }));
    await send(
      ReopenWithPrompt.create({
        issueNum,
        stage: "implementer",
        prompt: rejectedCommitPrompt(output),
      }),
      { await: true },
    );
  },
});
