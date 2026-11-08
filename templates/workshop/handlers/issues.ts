import { existsSync } from "node:fs";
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
  SessionStarted,
  StageEnded,
  StageStarted,
  TurnEnded,
} from "../events/events.ts";
import type { ClaudeOptions, SessionKind } from "../events/schema.ts";
import {
  currentStage,
  findIssue,
  findSession,
  issues,
  openClaude,
  runningSession,
  runsOf,
  STAGES,
  stageOf,
  type Issue,
  type Session,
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
import { workshop } from "../project.config.ts";
import { failurePrompt, slugOf } from "../workshop.ts";

export const createIssue = defineHandler({
  trigger: CreateIssue,
  handler: async (_, { fold, emit }) => {
    const issueNum = (await fold(issues)).last + 1;
    await emit(IssueCreated.create({ issueNum, createdAt: new Date().toISOString() }));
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
        title: payload.title ?? issue.title,
        prompt: payload.prompt ?? issue.prompt,
        writtenAt: new Date().toISOString(),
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
  const running = runningSession(issue);
  if (running) throw new Error(`Session ${running.sessionNum} is still running.`);
  const sessionNum = Math.max(0, ...Object.keys(issue.sessions).map(Number)) + 1;
  const ref = { issueNum: issue.issueNum, sessionNum };
  const startedAt = new Date().toISOString();
  await emit(SessionStarted.create({ ...ref, kind, prompt, claude, startedAt }));
  await emit(StageStarted.create({ ...ref, stage: "agent", startedAt }));
  return ref;
}

export const implementIssue = defineHandler({
  trigger: ImplementIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = findIssue(await fold(issues), payload.issueNum);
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
        startedAt: new Date().toISOString(),
      }),
    );
    await startSession(issue, "implement", payload.claude, undefined, emit);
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
  handler: async ({ payload }, { fold, emit }) => {
    const issue = open(findIssue(await fold(issues), payload.issueNum));
    return startSession(
      issue,
      payload.kind,
      payload.claude ?? issue.claude ?? {},
      payload.prompt,
      emit,
    );
  },
});

function idle(issue: Issue, resuming?: Session) {
  const running = runningSession(issue);
  if (!running) return;
  const { name } = currentStage(running);
  if (running.sessionNum === resuming?.sessionNum && name === "agent") return;
  throw new Error(`The ${name} stage is still running.`);
}

export const resumeSession = defineHandler({
  trigger: ResumeSession,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = open(findIssue(await fold(issues), payload.issueNum));
    const session = findSession(issue, payload.sessionNum);
    idle(issue, session);
    const agent = stageOf(session, "agent");
    if (!agent?.sessionId) throw new Error("The agent has not started yet.");
    let { prompt } = payload;
    if (payload.fixing && prompt === undefined) {
      const failed = stageOf(session, payload.fixing);
      if (failed?.output === undefined)
        throw new Error(`The ${payload.fixing} stage has no failure to send.`);
      prompt = failurePrompt(payload.fixing, failed.output, failed.log);
    }
    const claude = openClaude(agent);
    if (claude) await runs.fail(claude, { reason: "Claude was resumed with a new prompt." });
    await emit(
      StageStarted.create({
        issueNum: issue.issueNum,
        sessionNum: session.sessionNum,
        stage: "agent",
        prompt,
        startedAt: new Date().toISOString(),
      }),
    );
  },
});

export const runStage = defineHandler({
  trigger: RunStage,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = open(findIssue(await fold(issues), payload.issueNum));
    const session = findSession(issue, payload.sessionNum);
    idle(issue);
    const previous = STAGES[STAGES.indexOf(payload.stage) - 1]!;
    if (stageOf(session, previous)?.status === "pending") throw new Error(`Run ${previous} first.`);
    await emit(
      StageStarted.create({
        issueNum: issue.issueNum,
        sessionNum: session.sessionNum,
        stage: payload.stage,
        startedAt: new Date().toISOString(),
      }),
    );
  },
});

export const abortRebase = defineHandler({
  trigger: AbortRebase,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = findIssue(await fold(issues), payload.issueNum);
    const session = findSession(issue, payload.sessionNum);
    const agent = stageOf(session, "agent");
    if (session.kind !== "rebase" || agent?.status !== "running")
      throw new Error("The session has no rebase stopped on conflicts.");
    const reason = "The rebase was aborted.";
    const claude = openClaude(agent);
    if (claude) await runs.fail(claude, { reason });
    if (issue.worktree && (await rebaseInProgress(issue.worktree)))
      await git(issue.worktree, ["rebase", "--abort"]);
    await emit(
      StageEnded.create({
        issueNum: issue.issueNum,
        sessionNum: session.sessionNum,
        stage: "agent",
        outcome: "failed",
        output: reason,
        endedAt: new Date().toISOString(),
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
  const running = runningSession(issue);
  if (running) throw new Error(`Session ${running.sessionNum} is still running.`);
  if (!(await isClean(worktree))) throw new Error(`${worktree} has uncommitted changes.`);
  if ((await revParse(worktree, "HEAD")) === base)
    throw new Error(`Nothing was committed on ${branch}.`);
  return issue;
}

export const mergeIssue = defineHandler({
  trigger: MergeIssue,
  handler: async ({ payload }, { fold, emit }) => {
    const issue = await mergeable(open(findIssue(await fold(issues), payload.issueNum)));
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
        startedAt: new Date().toISOString(),
      }),
    );
  },
});

export const deleteIssue = defineHandler({
  trigger: DeleteIssue,
  handler: async ({ payload }, { fold, emit, runs }) => {
    const issue = findIssue(await fold(issues), payload.issueNum);
    for (const runId of runsOf(issue)) await runs.fail(runId, { reason: "The issue was deleted." });
    if (issue.worktree) await removeWorktree(workshop.target, issue.worktree);
    if (issue.branch) await deleteBranch(workshop.target, issue.branch);
    await emit(
      IssueDeleted.create({ issueNum: issue.issueNum, deletedAt: new Date().toISOString() }),
    );
  },
});

export const readRepository = defineHandler({
  trigger: ReadRepository,
  handler: async () => ({
    path: workshop.target,
    mainBranch: workshop.mainBranch,
    preview: workshop.preview,
    lint: workshop.lint,
    test: workshop.test,
    worktrees: await worktrees(workshop.target),
    commits: await log(workshop.target, workshop.mainBranch, 40),
  }),
});
