import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineWorkflow, sh, type WorkflowContext } from "stelisjs";
import {
  IssueRebased,
  SessionEnded,
  SessionResumed,
  SessionRunStarted,
  SessionStarted,
  StageEnded,
  StageRunStarted,
  StageStarted,
  TurnEnded,
} from "../events/events.ts";
import type { StageName } from "../events/schema.ts";
import {
  agentOf,
  claudeOwner,
  findIssue,
  findSession,
  issues,
  openClaude,
  stageOf,
  type Issue,
  type Session,
} from "../events/projection.ts";
import {
  git,
  isAncestor,
  isClean,
  rebaseInProgress,
  rebaseOnto,
  rebaseTarget,
  revParse,
} from "../git/git.ts";
import {
  claude,
  claudeFlags,
  commitPrompt,
  agentFlags,
  excerpt,
  LOG_DIR,
  implementPrompt,
  issueText,
  resolvePrompt,
} from "../workshop.ts";
import { workshop } from "../project.config.ts";

interface StageRef {
  issueNum: number;
  stage: StageName;
}

interface SessionRef {
  issueNum: number;
  sessionNum: number;
}

type SessionOutcome = { outcome: "done" } | { outcome: "failed"; output: string };

type Outcome =
  | { outcome: "done" | "skipped"; sha?: string }
  | { outcome: "failed"; output: string };

const ended = (ref: StageRef, outcome: Outcome, log?: string) =>
  StageEnded.create({
    ...ref,
    ...outcome,
    ...(outcome.outcome === "failed" ? { output: excerpt(outcome.output) } : {}),
    log,
    endedAt: new Date().toISOString(),
  });

const sessionEnded = (ref: SessionRef, outcome: SessionOutcome) =>
  SessionEnded.create({
    ...ref,
    ...outcome,
    endedAt: new Date().toISOString(),
  });

export const rebaseCommand = (onto: string) =>
  sh`node ${join(workshop.root, "scripts/rebase.ts")} ${onto}`;

export const checkLog = (runId: string) => join(LOG_DIR, `${runId}.log`);

export const checkCommand = (runId: string, command: string) =>
  sh`node ${join(workshop.root, "scripts/check.ts")} ${checkLog(runId)} ${command}`;

function scripted(worktree: string, name: string): boolean {
  try {
    const { scripts } = JSON.parse(readFileSync(join(worktree, "package.json"), "utf8"));
    return typeof scripts?.[name] === "string";
  } catch {
    return false;
  }
}

export function checkOf(worktree: string, stage: "lint" | "test"): string | undefined {
  const chosen = workshop[stage];
  if (chosen) return chosen;
  return scripted(worktree, stage) ? `pnpm ${stage}` : undefined;
}

async function rebaseOutcome(
  issue: Issue,
  trunk: string,
  onto: string | undefined,
  emit: WorkflowContext["emit"],
): Promise<SessionOutcome> {
  const { issueNum, worktree = "" } = issue;
  const target = await rebaseTarget(worktree, trunk);
  const base = onto ?? (await revParse(worktree, target));
  const sha = await revParse(worktree, "HEAD");
  if (!(await isAncestor(worktree, base, sha)))
    return { outcome: "failed", output: `The rebase was aborted; the branch is not on ${target}.` };
  await emit(
    IssueRebased.create({ issueNum, onto: target, base, sha, rebasedAt: new Date().toISOString() }),
  );
  return { outcome: "done" };
}

async function commitOutcome(worktree: string, message: string | undefined): Promise<Outcome> {
  if (await isClean(worktree)) return { outcome: "done", sha: await revParse(worktree, "HEAD") };
  return {
    outcome: "failed",
    output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
  };
}

async function runClaude(
  cwd: string,
  args: (runId: string) => string[],
  announce: (runId: string) => Promise<void>,
  { execute }: WorkflowContext,
): Promise<{ runId: string; finished: boolean }> {
  let runId = "";
  try {
    const { exitCode } = await execute({
      cwd,
      command: async (step) => {
        runId = step.runId;
        await announce(runId);
        return claude(workshop.url, ...args(runId));
      },
    });
    return { runId, finished: typeof exitCode !== "number" || exitCode === 0 };
  } catch {
    return { runId, finished: false };
  }
}

async function sessionStillRunning(ref: SessionRef, runId: string, fold: WorkflowContext["fold"]) {
  const session = findSession(findIssue(await fold(issues), ref.issueNum), ref.sessionNum);
  return session.status === "running" && session.runId === runId;
}

async function stageStillRunning(ref: StageRef, runId: string, fold: WorkflowContext["fold"]) {
  const stage = stageOf(findIssue(await fold(issues), ref.issueNum), ref.stage);
  return stage?.status === "running" && stage.runId === runId;
}

async function agent(
  issue: Issue,
  session: Session,
  prompt: string | undefined,
  ctx: WorkflowContext,
) {
  const { worktree = "" } = issue;
  const ref: SessionRef = { issueNum: issue.issueNum, sessionNum: session.sessionNum };
  const announce = (resumes?: string, onto?: string) => async (runId: string) => {
    await ctx.emit(SessionRunStarted.create({ ...ref, runId, sessionId: resumes ?? runId, onto }));
  };
  const flags = agentFlags(session.claude);
  const text = (value?: string) => (value === undefined ? [] : [value]);
  let started: { runId: string; finished: boolean };
  if (session.sessionId) {
    const resume = session.sessionId;
    started = await runClaude(
      worktree,
      () => [...flags, "--resume", resume, ...text(prompt)],
      announce(resume),
      ctx,
    );
  } else if (session.kind === "rebase") {
    const trunk = workshop.mainBranch;
    try {
      await ctx.execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await ctx.emit(SessionRunStarted.create({ ...ref, runId }));
          return rebaseCommand(trunk);
        },
      });
    } catch {
      const onto = await rebaseOnto(worktree);
      if (!onto) {
        await ctx.emit(sessionEnded(ref, { outcome: "failed", output: "The rebase failed." }));
        return;
      }
      const target = await rebaseTarget(worktree, trunk);
      started = await runClaude(
        worktree,
        (runId) => [...flags, "--session-id", runId, resolvePrompt(issueText(issue), target)],
        announce(undefined, onto),
        ctx,
      );
      return agentExited(issue, session, ref, started, onto, ctx);
    }
    await ctx.emit(sessionEnded(ref, await rebaseOutcome(issue, trunk, undefined, ctx.emit)));
    return;
  } else {
    const opening =
      session.kind === "implement" ? implementPrompt(issueText(issue)) : session.prompt;
    started = await runClaude(
      worktree,
      (runId) => [...flags, "--session-id", runId, ...text(opening)],
      announce(),
      ctx,
    );
  }
  return agentExited(issue, session, ref, started, session.onto, ctx);
}

async function agentExited(
  issue: Issue,
  session: Session,
  ref: SessionRef,
  { runId, finished }: { runId: string; finished: boolean },
  onto: string | undefined,
  ctx: WorkflowContext,
) {
  if (!(await sessionStillRunning(ref, runId, ctx.fold))) return;
  const { worktree = "" } = issue;
  if (!finished) {
    await ctx.emit(
      sessionEnded(ref, { outcome: "failed", output: "Claude exited before its turn ended." }),
    );
    return;
  }
  if (session.kind !== "rebase") {
    await ctx.emit(sessionEnded(ref, { outcome: "done" }));
    return;
  }
  if (await rebaseInProgress(worktree)) {
    await ctx.emit(
      sessionEnded(ref, {
        outcome: "failed",
        output: "Claude exited with the rebase in progress.",
      }),
    );
    return;
  }
  await ctx.emit(
    sessionEnded(ref, await rebaseOutcome(issue, workshop.mainBranch, onto, ctx.emit)),
  );
}

async function logged(
  ref: StageRef,
  worktree: string,
  command: string,
  ctx: WorkflowContext,
): Promise<{ outcome: Outcome; log?: string }> {
  let log = "";
  try {
    await ctx.execute({
      cwd: worktree,
      command: async ({ runId }) => {
        log = checkLog(runId);
        await ctx.emit(StageRunStarted.create({ ...ref, runId }));
        return checkCommand(runId, command);
      },
    });
  } catch (error) {
    const output = existsSync(log) ? readFileSync(log, "utf8").trim() : "";
    const reason = error instanceof Error ? error.message : String(error);
    return {
      outcome: { outcome: "failed", output: output || `\`${command}\` failed: ${reason}` },
      log: output ? log : undefined,
    };
  }
  return { outcome: { outcome: "done" } };
}

async function setup(issue: Issue, ref: StageRef, ctx: WorkflowContext) {
  const { worktree = "" } = issue;
  const command = workshop.setup;
  const { outcome, log }: { outcome: Outcome; log?: string } = command
    ? await logged(ref, worktree, command, ctx)
    : { outcome: { outcome: "skipped" } };
  await ctx.emit(ended(ref, outcome, log));
  if (outcome.outcome === "failed") return;
  const current = findIssue(await ctx.fold(issues), issue.issueNum);
  if (agentOf(current)) return;
  await ctx.emit(
    SessionStarted.create({
      issueNum: issue.issueNum,
      sessionNum: 1,
      kind: "implement",
      claude: current.claude ?? {},
      startedAt: new Date().toISOString(),
    }),
  );
}

async function check(
  issue: Issue,
  ref: StageRef & { stage: "lint" | "test" },
  ctx: WorkflowContext,
) {
  const { worktree = "" } = issue;
  const command = checkOf(worktree, ref.stage);
  if (!command) {
    await ctx.emit(ended(ref, { outcome: "skipped" }));
    return;
  }
  const { outcome, log } = await logged(ref, worktree, command, ctx);
  await ctx.emit(ended(ref, outcome, log));
}

async function commit(issue: Issue, ref: StageRef, ctx: WorkflowContext) {
  const { worktree = "" } = issue;
  if (await isClean(worktree)) {
    await ctx.emit(ended(ref, { outcome: "skipped" }));
    return;
  }
  await git(worktree, ["add", "-A"]);
  const prompt = commitPrompt(issueText(issue), workshop.mainBranch);
  const { runId, finished } = await runClaude(
    worktree,
    (runId) => [
      ...claudeFlags({ ...issue.claude, model: "sonnet" }),
      "--session-id",
      runId,
      prompt,
    ],
    async (runId) => {
      await ctx.emit(StageRunStarted.create({ ...ref, runId, sessionId: runId }));
    },
    ctx,
  );
  if (!(await stageStillRunning(ref, runId, ctx.fold))) return;
  await ctx.emit(
    ended(
      ref,
      finished
        ? await commitOutcome(worktree, undefined)
        : { outcome: "failed", output: "Claude exited before committing." },
    ),
  );
}

export const stage = defineWorkflow({
  name: "stage",
  trigger: StageStarted,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, ctx) => {
    const issue = findIssue(await ctx.fold(issues), payload.issueNum);
    if (!stageOf(issue, payload.stage)) return;
    const ref = { issueNum: issue.issueNum };
    switch (payload.stage) {
      case "setup":
        return setup(issue, { ...ref, stage: "setup" }, ctx);
      case "lint":
      case "test":
        return check(issue, { ...ref, stage: payload.stage }, ctx);
      case "commit":
        return commit(issue, { ...ref, stage: "commit" }, ctx);
    }
  },
});

export const session = defineWorkflow({
  name: "session",
  trigger: [SessionStarted, SessionResumed],
  concurrency: { limit: Infinity },
  handler: async (event, ctx) => {
    const issue = findIssue(await ctx.fold(issues), event.payload.issueNum);
    const prompt = SessionResumed.is(event) ? event.payload.prompt : undefined;
    return agent(issue, findSession(issue, event.payload.sessionNum), prompt, ctx);
  },
});

export const turnEnded = defineWorkflow({
  name: "turnEnded",
  trigger: TurnEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, ctx) => {
    const found = claudeOwner(await ctx.fold(issues), payload.sessionId);
    const worktree = found?.issue.worktree;
    if (!found || !worktree) return;
    const { issue } = found;
    if (found.session) {
      const { session } = found;
      const ref = { issueNum: issue.issueNum, sessionNum: session.sessionNum };
      if (session.kind !== "rebase") {
        await ctx.emit(sessionEnded(ref, { outcome: "done" }));
        return;
      }
      if (await rebaseInProgress(worktree)) return;
      await ctx.emit(
        sessionEnded(ref, await rebaseOutcome(issue, workshop.mainBranch, session.onto, ctx.emit)),
      );
      const runId = openClaude(session);
      if (runId) await ctx.runs.fail(runId, { reason: "The rebase is over." });
      return;
    }
    const { stage } = found;
    if (stage.name !== "commit") return;
    const outcome = await commitOutcome(worktree, payload.message);
    await ctx.emit(ended({ issueNum: issue.issueNum, stage: "commit" }, outcome));
    const runId = openClaude(stage);
    if (runId)
      await ctx.runs.fail(runId, {
        reason: outcome.outcome === "done" ? "The work is committed." : "The commit failed.",
      });
  },
});
