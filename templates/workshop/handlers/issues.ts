import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineHandler, type HandlerContext } from "stelisjs";
import {
  AbortRebase,
  CreateIssue,
  DeleteIssue,
  EndTurn,
  ImplementIssue,
  MergeIssue,
  PreviewIssue,
  ReadDiff,
  ReadRepository,
  ResumeSession,
  RunStage,
  StartSession,
  WriteIssue,
} from "../commands/commands.ts";
import {
  ImplementationStarted,
  IssueCreated,
  IssueDeleted,
  IssueWritten,
  MergeStarted,
  PreviewStarted,
  SessionEnded,
  SessionResumed,
  SessionStarted,
  StageEnded,
  StageStarted,
  TurnEnded,
} from "../events/events.ts";
import type { ClaudeOptions, SessionKind } from "../events/schema.ts";
import {
  agentOf,
  issues,
  newSessionNum,
  openClaude,
  runsOf,
  stageOf,
  stillRunning,
  type Issue,
} from "../events/projection.ts";
import {
  addWorktree,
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
import { failurePrompt, LOG_DIR, slugOf } from "../workshop.ts";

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

async function startSession(
  issue: Issue,
  kind: SessionKind,
  claude: ClaudeOptions,
  prompt: string | undefined,
  emit: HandlerContext["emit"],
) {
  const ref = { issueNum: issue.issueNum, sessionNum: newSessionNum(issue) };
  await emit(SessionStarted.create({ ...ref, kind, prompt, claude }));
  return ref;
}

export const implementIssue = defineHandler({
  trigger: ImplementIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.status !== "new") throw new Error("The issue is already being implemented.");
    const title = payload.title ?? issue.title;
    if (!title && !payload.prompt.trim())
      throw new Error("Give the issue a title or a description.");
    const slug = slugOf(issue.issueNum, title);
    const branch = `issue/${slug}`;
    const worktree = join(workshop.worktreeRoot, slug);
    await addWorktree(workshop.target, worktree, branch, workshop.mainBranch);
    await emit(
      ImplementationStarted.create({
        issueNum: issue.issueNum,
        prompt: payload.prompt,
        title,
        branch,
        worktree,
        base: await revParse(workshop.target, workshop.mainBranch),
        claude: payload.claude,
      }),
    );
    await emit(
      StageStarted.create({
        issueNum: issue.issueNum,
        stage: "setup",
      }),
    );
  },
});

export const startImplementation = defineHandler({
  trigger: StageEnded,
  handler: async ({ payload }, { getState, emit }) => {
    if (payload.stage !== "setup" || payload.outcome === "failed") return;
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (agentOf(issue)) return;
    await startSession(issue, "implement", issue.claude ?? {}, undefined, emit);
  },
});

function withWorktree(issue: Issue): Issue {
  if (!issue.worktree) throw new Error("The issue has no worktree yet.");
  if (!existsSync(issue.worktree)) throw new Error(`The worktree ${issue.worktree} is gone.`);
  return issue;
}

function open(issue: Issue): Issue {
  if (issue.status === "new") throw new Error("The issue is not implemented yet.");
  if (issue.status === "merged") throw new Error("The issue is merged.");
  return withWorktree(issue);
}

export const startSessionHandler = defineHandler({
  trigger: StartSession,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = open(findIssue(payload.issueNum));
    return startSession(
      issue,
      payload.kind,
      payload.claude ?? issue.claude ?? {},
      payload.prompt,
      emit,
    );
  },
});

export const resumeSession = defineHandler({
  trigger: ResumeSession,
  handler: async ({ payload }, { getState, emit, runs }) => {
    const { findIssue, findSession } = await getState(issues);
    const issue = open(findIssue(payload.issueNum));
    const session = findSession(payload.issueNum, payload.sessionNum);
    if (!session.sessionId) throw new Error("The session has not started Claude.");
    let { prompt } = payload;
    if (payload.fixing && prompt === undefined) {
      const failed = stageOf(issue, payload.fixing);
      if (failed?.output === undefined)
        throw new Error(`The ${payload.fixing} stage has no failure to send.`);
      const log = join(LOG_DIR, `${failed.runId ?? `${issue.issueNum}-${failed.name}`}.log`);
      mkdirSync(LOG_DIR, { recursive: true });
      writeFileSync(log, failed.output);
      prompt = failurePrompt(payload.fixing, failed.output, log);
    }
    const claude = openClaude(session);
    if (claude) await runs.fail(claude, { reason: "Claude was resumed with a new prompt." });
    await emit(
      SessionResumed.create({
        issueNum: issue.issueNum,
        sessionNum: session.sessionNum,
        prompt,
      }),
    );
  },
});

export const runStage = defineHandler({
  trigger: RunStage,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = open(findIssue(payload.issueNum));
    const stage = stageOf(issue, payload.stage);
    if (!stage) throw new Error(`Issue #${issue.issueNum} has no ${payload.stage} stage.`);
    if (stage.status === "running")
      throw new Error(`The ${payload.stage} stage is already running.`);
    await emit(
      StageStarted.create({
        issueNum: issue.issueNum,
        stage: payload.stage,
      }),
    );
  },
});

export const abortRebase = defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { getState, emit, runs }) => {
    const { findIssue, findSession } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const session = findSession(payload.issueNum, payload.sessionNum);
    if (session.kind !== "rebase" || session.status !== "running")
      throw new Error("The session has no rebase stopped on conflicts.");
    const reason = "The rebase was aborted.";
    const claude = openClaude(session);
    if (claude) await runs.fail(claude, { reason });
    if (issue.worktree && (await rebaseInProgress(issue.worktree)))
      await git(issue.worktree, ["rebase", "--abort"]);
    await emit(
      SessionEnded.create({
        issueNum: issue.issueNum,
        sessionNum: session.sessionNum,
        outcome: "failed",
        output: reason,
      }),
    );
  },
});

export const previewIssue = defineHandler({
  trigger: PreviewIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = withWorktree(findIssue(payload.issueNum));
    await emit(PreviewStarted.create({ issueNum: issue.issueNum }));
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
  const running = stillRunning(issue);
  if (running) throw new Error(running);
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  if ((await revParse(worktree, "HEAD")) === base)
    throw new Error(`Nothing was committed on ${branch}.`);
  return issue;
}

export const mergeIssue = defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = await mergeable(open(findIssue(payload.issueNum)));
    const { mainBranch, target } = workshop;
    const current = checkedOutBranch(target);
    if (current !== mainBranch)
      throw new Error(
        `${target} has ${current} checked out, so ${issue.branch} cannot merge into ${mainBranch}.`,
      );
    await emit(
      MergeStarted.create({
        issueNum: issue.issueNum,
        into: mainBranch,
        checkout: target,
      }),
    );
  },
});

export const deleteIssue = defineHandler({
  trigger: DeleteIssue,
  handler: async ({ payload }, { getState, emit, runs }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    for (const runId of runsOf(issue)) await runs.fail(runId, { reason: "The issue was deleted." });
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
