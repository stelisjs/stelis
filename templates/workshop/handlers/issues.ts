import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler, RunAlreadyTerminal, sh } from "stelisjs";
import {
  AbortRebase,
  CreateIssue,
  DeleteIssue,
  EndTurn,
  MergeIssue,
  PreviewIssue,
  ReadDiff,
  ReadMergeCheck,
  ReadRepository,
  StopRuns,
  WriteIssue,
} from "../commands/commands.ts";
import {
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueWritten,
  MergeFailed,
  MergeStarted,
  PreviewStarted,
  TrunkMoved,
  TurnEnded,
} from "../events/events.ts";
import { issues, type Issue } from "../events/projection.ts";
import {
  canMerge,
  checkedOutBranch,
  deleteBranch,
  diffStat,
  git,
  isClean,
  log,
  rebaseInProgress,
  removeWorktree,
  revParse,
  worktrees,
} from "../git/git.ts";
import { workshop } from "../project.config.ts";
import { checkIfIssueIsReady, checkIfWorktreeIsReady, worktreeOf } from "./run.ts";

export const previewCommand = () =>
  sh`node ${join(workshop.root, "scripts/preview.ts")} ${workshop.previewDatabase} ${workshop.preview}`;

export const mergeCommand = (branch: string) =>
  sh`node ${join(workshop.root, "scripts/merge.ts")} ${branch}`;

export const createIssue = defineHandler({
  trigger: CreateIssue,
  handler: async (_, { getState, emit }) => {
    const issueNum = (await getState(issues)).last + 1;
    await emit(IssueCreated.create({ issueNum }));
    return { issueNum };
  },
});

export const writeIssue = defineHandler({
  trigger: WriteIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.status !== "new") throw new Error("The issue is already being implemented.");
    await emit(
      IssueWritten.create({
        issueNum: issue.issueNum,
        title: payload.title ?? issue.title,
        prompt: payload.prompt ?? issue.prompt,
      }),
    );
  },
});

export const abortRebase = defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const worktree = worktreeOf(findIssue(payload.issueNum));
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");
    await git(worktree, ["rebase", "--abort"]);
    return { outcome: "failed" as const, output: "The rebase was aborted." };
  },
});

export const stopRuns = defineHandler({
  trigger: StopRuns,
  handler: async ({ payload }, { runs }) => {
    for (const runId of payload.runIds) {
      try {
        await runs.fail(runId, { reason: "Stopped." });
      } catch (err) {
        if (!(err instanceof RunAlreadyTerminal)) throw err;
      }
    }
  },
});

export const previewIssue = defineHandler({
  trigger: PreviewIssue,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { getState, emit, execute }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const worktree = worktreeOf(issue);
    const { issueNum } = issue;
    await emit(PreviewStarted.create({ issueNum }));
    await execute({ cwd: worktree, tags: { issueNum }, command: previewCommand() });
  },
});

export const endTurn = defineHandler({
  trigger: EndTurn,
  handler: async ({ payload }, { emit }) => {
    await emit(
      TurnEnded.create({ sessionId: payload.session_id, message: payload.last_assistant_message }),
    );
  },
});

async function mergeable(issue: Issue): Promise<Issue> {
  const { worktree = "", branch, base = "" } = issue;
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  if ((await revParse(worktree, "HEAD")) === base)
    throw new Error(`Nothing was committed on ${branch}.`);
  return issue;
}

export const mergeIssue = defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, { getState, emit, execute }) => {
    const { findIssue } = await getState(issues);
    const found = findIssue(payload.issueNum);
    checkIfIssueIsReady(found);
    checkIfWorktreeIsReady(found);
    const issue = await mergeable(found);
    const { mainBranch, target } = workshop;
    const current = checkedOutBranch(target);
    if (current !== mainBranch)
      throw new Error(
        `${target} has ${current} checked out, so ${issue.branch} cannot merge into ${mainBranch}.`,
      );
    const { issueNum, branch = "" } = issue;
    await emit(MergeStarted.create({ issueNum, into: mainBranch }));
    const { exitCode } = await execute({
      cwd: target,
      tags: { issueNum },
      command: mergeCommand(branch),
    });
    if (exitCode !== 0) {
      await emit(MergeFailed.create({ issueNum, reason: `The merge into ${mainBranch} failed.` }));
      return;
    }
    const head = await revParse(target, branch);
    const sha = await revParse(target, mainBranch);
    await emit(IssueMerged.create({ issueNum, head, sha }));
    await emit(TrunkMoved.create({ sha }));
  },
});

export const deleteIssue = defineHandler({
  trigger: DeleteIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.worktree) await removeWorktree(workshop.target, issue.worktree);
    if (issue.branch) await deleteBranch(workshop.target, issue.branch);
    await emit(IssueDeleted.create({ issueNum: issue.issueNum }));
  },
});

export const readRepository = defineHandler({
  trigger: ReadRepository,
  handler: async () => ({
    path: workshop.target,
    mainBranch: workshop.mainBranch,
    preview: workshop.preview,
    setup: workshop.setup,
    format: workshop.format,
    lint: workshop.lint,
    test: workshop.test,
    worktrees: await worktrees(workshop.target),
    commits: await log(workshop.target, workshop.mainBranch, 40),
  }),
});

export const readDiff = defineHandler({
  trigger: ReadDiff,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { worktree, base } = findIssue(payload.issueNum);
    return worktree && base && existsSync(worktree)
      ? diffStat(worktree, base)
      : { added: 0, removed: 0 };
  },
});

export const readMergeCheck = defineHandler({
  trigger: ReadMergeCheck,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { branch } = findIssue(payload.issueNum);
    if (!branch) throw new Error("The issue has no branch yet.");
    const onto = workshop.mainBranch;
    const [sha, head] = await Promise.all([
      revParse(workshop.target, onto),
      revParse(workshop.target, branch),
    ]);
    return { onto, sha, head, mergeable: await canMerge(workshop.target, sha, head) };
  },
});
