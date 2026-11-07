import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import {
  AbortRebase,
  CommitIssue,
  CreateIssue,
  DeleteIssue,
  EndTurn,
  ImplementIssue,
  MergeIssue,
  PreviewIssue,
  ReadRepository,
  RebaseIssue,
  ReopenImplementation,
  ReopenWithPrompt,
  ResolveConflict,
  WriteIssue,
} from "../commands/commands.ts";
import {
  CommitStarted,
  ImplementationReopened,
  ImplementationStarted,
  MergeStarted,
  PreviewStarted,
  RebaseAborted,
  RebaseStarted,
  ResolutionStarted,
  IssueCreated,
  IssueDeleted,
  IssueWritten,
  TurnEnded,
} from "../events/events.ts";
import {
  findIssue,
  mergesInto,
  openClaude,
  runsOf,
  subIssuesOf,
  issues,
  type Issue,
} from "../events/projection.ts";
import {
  addWorktree,
  checkedOutBranch,
  deleteBranch,
  git,
  isClean,
  log,
  rebaseInProgress,
  removeWorktree,
  revParse,
  worktrees,
} from "../git/git.ts";
import { slugOf, titleOf, type Workshop } from "../workshop.ts";

export const createIssue = defineHandler({
  trigger: CreateIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(issues);
    if (payload.parent) {
      const parent = findIssue(state, payload.parent);
      if (!parent.branch) throw new Error("The parent issue has no branch yet.");
      if (parent.status === "merged")
        throw new Error("The parent issue is merged; branch off its commit instead.");
    }
    const issueNum = state.last + 1;
    await emit(IssueCreated.create({ issueNum, ...payload, createdAt: new Date().toISOString() }));
    return { issueNum };
  },
});

export const writeIssue = defineHandler({
  trigger: WriteIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = findIssue(await fold(issues), payload.issueNum);
    if (issue.status !== "new") throw new Error("The issue is already being implemented.");
    await emit(
      IssueWritten.create({
        issueNum: issue.issueNum,
        prompt: payload.prompt,
        title: titleOf(payload.prompt),
        writtenAt: new Date().toISOString(),
      }),
    );
  },
});

export const implementIssue = (workshop: Workshop) =>
  defineHandler({
    trigger: ImplementIssue,
    handler: async ({ payload }, { fold, emit }) => {
      const state = await fold(issues);
      const issue = findIssue(state, payload.issueNum);
      if (issue.status !== "new") throw new Error("The issue is already being implemented.");
      const title = titleOf(payload.prompt);
      const slug = slugOf(issue.issueNum, title);
      const branch = `issue/${slug}`;
      const worktree = join(workshop.worktreeRoot, slug);
      const parent = issue.parent ? findIssue(state, issue.parent) : undefined;
      const from = parent?.branch ?? issue.base ?? workshop.mainBranch;
      await addWorktree(workshop.target, worktree, branch, from);
      await emit(
        ImplementationStarted.create({
          issueNum: issue.issueNum,
          prompt: payload.prompt,
          title,
          branch,
          worktree,
          base: await revParse(workshop.target, from),
          claude: payload.claude,
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

function withWorktree(issue: Issue): Issue {
  if (!issue.worktree) throw new Error("The issue has no worktree yet.");
  if (!existsSync(issue.worktree)) throw new Error(`The worktree ${issue.worktree} is gone.`);
  return issue;
}

function implemented(issue: Issue): Issue {
  if (issue.status !== "implemented") throw new Error("The issue is not implemented yet.");
  return withWorktree(issue);
}

export const reopenImplementation = defineHandler({
  trigger: ReopenImplementation,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = implemented(findIssue(await fold(issues), payload.issueNum));
    if (openClaude(issue)) throw new Error("Claude is still open.");
    await emit(
      ImplementationReopened.create({
        issueNum: issue.issueNum,
        newSession: payload.newSession,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

function implementing(issue: Issue): Issue {
  if (issue.status !== "implementing" && issue.status !== "implemented")
    throw new Error("The issue is not being implemented.");
  if (!issue.sessionId) throw new Error("The implementer has not started yet.");
  return withWorktree(issue);
}

export const reopenWithPrompt = defineHandler({
  trigger: ReopenWithPrompt,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = implementing(findIssue(await fold(issues), payload.issueNum));
    const open = openClaude(issue);
    if (open) await runs.fail(open, { reason: "Claude was reopened with a new prompt." });
    await emit(
      ImplementationReopened.create({
        issueNum: issue.issueNum,
        newSession: false,
        prompt: payload.prompt,
        reopenedAt: new Date().toISOString(),
      }),
    );
  },
});

export const previewIssue = defineHandler({
  trigger: PreviewIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = withWorktree(findIssue(await fold(issues), payload.issueNum));
    await emit(
      PreviewStarted.create({ issueNum: issue.issueNum, startedAt: new Date().toISOString() }),
    );
  },
});

export const rebaseIssue = (workshop: Workshop) =>
  defineHandler({
    trigger: RebaseIssue,
    handler: async ({ payload }, { fold, emit }) => {
      const state = await fold(issues);
      const issue = implemented(findIssue(state, payload.issueNum));
      await emit(
        RebaseStarted.create({
          issueNum: issue.issueNum,
          onto: mergesInto(state, issue)?.branch ?? workshop.mainBranch,
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

function resolving(issue: Issue): Issue {
  if (issue.status !== "resolving")
    throw new Error("The issue has no rebase stopped on conflicts.");
  return issue;
}

export const resolveConflict = defineHandler({
  trigger: ResolveConflict,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = resolving(findIssue(await fold(issues), payload.issueNum));
    if (openClaude(issue.rebase?.resolver)) throw new Error("The resolver's Claude is still open.");
    await emit(
      ResolutionStarted.create({ issueNum: issue.issueNum, startedAt: new Date().toISOString() }),
    );
  },
});

export const abortRebase = defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = resolving(findIssue(await fold(issues), payload.issueNum));
    const reason = "The rebase was aborted.";
    const resolver = openClaude(issue.rebase?.resolver);
    if (resolver) await runs.fail(resolver, { reason });
    if (issue.worktree && (await rebaseInProgress(issue.worktree)))
      await git(issue.worktree, ["rebase", "--abort"]);
    await emit(RebaseAborted.create({ issueNum: issue.issueNum, reason }));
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

export const commitIssue = defineHandler({
  trigger: CommitIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = implemented(findIssue(await fold(issues), payload.issueNum));
    const { worktree = "", base = "" } = issue;
    if ((await isClean(worktree)) && (await revParse(worktree, "HEAD")) === base)
      throw new Error("There is nothing to commit.");
    await emit(
      CommitStarted.create({ issueNum: issue.issueNum, startedAt: new Date().toISOString() }),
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

export const mergeIssue = (workshop: Workshop) =>
  defineHandler({
    trigger: MergeIssue,
    handler: async ({ payload }, { fold, emit }) => {
      const state = await fold(issues);
      const issue = await mergeable(implemented(findIssue(state, payload.issueNum)));
      const into = mergesInto(state, issue) ?? {
        branch: workshop.mainBranch,
        checkout: workshop.target,
      };
      const current = checkedOutBranch(into.checkout);
      if (current !== into.branch)
        throw new Error(
          `${into.checkout} has ${current} checked out, so ${issue.branch} cannot merge into ${into.branch}.`,
        );
      await emit(
        MergeStarted.create({
          issueNum: issue.issueNum,
          into: into.branch,
          checkout: into.checkout,
          startedAt: new Date().toISOString(),
        }),
      );
    },
  });

export const deleteIssue = (workshop: Workshop) =>
  defineHandler({
    trigger: DeleteIssue,
    handler: async ({ payload }, { fold, emit, runs }) => {
      const state = await fold(issues);
      const issue = findIssue(state, payload.issueNum);
      if (subIssuesOf(state, issue.issueNum).length)
        throw new Error("Delete its sub-issues first.");
      for (const runId of runsOf(issue))
        await runs.fail(runId, { reason: "The issue was deleted." });
      if (issue.worktree) await removeWorktree(workshop.target, issue.worktree);
      if (issue.branch) await deleteBranch(workshop.target, issue.branch);
      await emit(
        IssueDeleted.create({ issueNum: issue.issueNum, deletedAt: new Date().toISOString() }),
      );
    },
  });

export const readRepository = (workshop: Workshop) =>
  defineHandler({
    trigger: ReadRepository,
    handler: async () => ({
      path: workshop.target,
      mainBranch: workshop.mainBranch,
      preview: workshop.preview,
      worktrees: await worktrees(workshop.target),
      commits: await log(workshop.target, workshop.mainBranch, 40),
    }),
  });
