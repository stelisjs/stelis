import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineWorkflow, sh, type WorkflowContext } from "stelisjs";
import { ResumeSession } from "../commands/commands.ts";
import {
  IssueRebased,
  StageEnded,
  StageRunStarted,
  StageStarted,
  TurnEnded,
} from "../events/events.ts";
import type { StageName } from "../events/schema.ts";
import {
  findIssue,
  findSession,
  issues,
  mergesInto,
  openClaude,
  ROUNDS,
  STAGES,
  stageByClaude,
  stageOf,
  type Issue,
  type Session,
  type Stage,
} from "../events/projection.ts";
import { git, isAncestor, isClean, rebaseInProgress, rebaseTarget, revParse } from "../git/git.ts";
import {
  claude,
  claudeFlags,
  commitPrompt,
  agentFlags,
  excerpt,
  failurePrompt,
  LOG_DIR,
  implementPrompt,
  issueText,
  resolvePrompt,
  type Workshop,
} from "../workshop.ts";

interface StageRef {
  issueNum: number;
  sessionNum: number;
  stage: StageName;
}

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

export const rebaseCommand = (workshop: Workshop, onto: string) =>
  sh`node ${join(workshop.root, "scripts/rebase.ts")} ${onto}`;

export const checkLog = (runId: string) => join(LOG_DIR, `${runId}.log`);

export const checkCommand = (workshop: Workshop, runId: string, command: string) =>
  sh`node ${join(workshop.root, "scripts/check.ts")} ${checkLog(runId)} ${command}`;

function scripted(worktree: string, name: string): boolean {
  try {
    const { scripts } = JSON.parse(readFileSync(join(worktree, "package.json"), "utf8"));
    return typeof scripts?.[name] === "string";
  } catch {
    return false;
  }
}

export function checkOf(
  workshop: Workshop,
  worktree: string,
  stage: "lint" | "test",
): string | undefined {
  const chosen = workshop[stage];
  if (chosen) return chosen;
  return scripted(worktree, stage) ? `pnpm ${stage}` : undefined;
}

const ontoOf = (workshop: Workshop, issue: Issue, ctx: Pick<WorkflowContext, "fold">) =>
  ctx.fold(issues).then((state) => mergesInto(state, issue)?.branch ?? workshop.mainBranch);

async function rebaseOutcome(
  issue: Issue,
  onto: string,
  emit: WorkflowContext["emit"],
): Promise<Outcome> {
  const { issueNum, worktree = "" } = issue;
  const target = await rebaseTarget(worktree, onto);
  const base = await revParse(worktree, target);
  const sha = await revParse(worktree, "HEAD");
  if (!(await isAncestor(worktree, base, sha)))
    return { outcome: "failed", output: `The rebase was aborted; the branch is not on ${target}.` };
  await emit(
    IssueRebased.create({ issueNum, onto: target, base, sha, rebasedAt: new Date().toISOString() }),
  );
  return { outcome: "done", sha };
}

async function commitOutcome(worktree: string, message: string | undefined): Promise<Outcome> {
  if (await isClean(worktree)) return { outcome: "done", sha: await revParse(worktree, "HEAD") };
  return {
    outcome: "failed",
    output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
  };
}

async function runClaude(
  ref: StageRef,
  cwd: string,
  args: (runId: string) => string[],
  resumes: string | undefined,
  { execute, emit }: WorkflowContext,
): Promise<{ runId: string; finished: boolean }> {
  let runId = "";
  try {
    const { exitCode } = await execute({
      cwd,
      command: async (step) => {
        runId = step.runId;
        await emit(StageRunStarted.create({ ...ref, runId, sessionId: resumes ?? runId }));
        const [url = "", ...rest] = args(runId);
        return claude(url, ...rest);
      },
    });
    return { runId, finished: typeof exitCode !== "number" || exitCode === 0 };
  } catch {
    return { runId, finished: false };
  }
}

const stillRunning = async (ref: StageRef, runId: string, fold: WorkflowContext["fold"]) => {
  const stage = stageOf(
    findSession(findIssue(await fold(issues), ref.issueNum), ref.sessionNum),
    ref.stage,
  );
  return stage?.status === "running" && stage.runId === runId;
};

async function agent(
  workshop: Workshop,
  issue: Issue,
  session: Session,
  stage: Stage,
  prompt: string | undefined,
  ctx: WorkflowContext,
) {
  const { worktree = "" } = issue;
  const ref: StageRef = {
    issueNum: issue.issueNum,
    sessionNum: session.sessionNum,
    stage: "agent",
  };
  const flags = [workshop.url, ...agentFlags(session.claude)];
  const text = (value?: string) => (value === undefined ? [] : [value]);
  let started: { runId: string; finished: boolean };
  if (stage.sessionId) {
    const resume = stage.sessionId;
    started = await runClaude(
      ref,
      worktree,
      () => [...flags, "--resume", resume, ...text(prompt)],
      resume,
      ctx,
    );
  } else if (session.kind === "rebase") {
    const onto = await ontoOf(workshop, issue, ctx);
    try {
      await ctx.execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await ctx.emit(StageRunStarted.create({ ...ref, runId }));
          return rebaseCommand(workshop, onto);
        },
      });
    } catch {
      if (!(await rebaseInProgress(worktree))) {
        await ctx.emit(ended(ref, { outcome: "failed", output: "The rebase failed." }));
        return;
      }
      const target = await rebaseTarget(worktree, onto);
      started = await runClaude(
        ref,
        worktree,
        (runId) => [...flags, "--session-id", runId, resolvePrompt(issueText(issue), target)],
        undefined,
        ctx,
      );
      return agentExited(workshop, issue, session, ref, started, ctx);
    }
    await ctx.emit(ended(ref, await rebaseOutcome(issue, onto, ctx.emit)));
    return;
  } else {
    const opening =
      session.kind === "implement" ? implementPrompt(issueText(issue)) : session.prompt;
    started = await runClaude(
      ref,
      worktree,
      (runId) => [...flags, "--session-id", runId, ...text(opening)],
      undefined,
      ctx,
    );
  }
  return agentExited(workshop, issue, session, ref, started, ctx);
}

async function agentExited(
  workshop: Workshop,
  issue: Issue,
  session: Session,
  ref: StageRef,
  { runId, finished }: { runId: string; finished: boolean },
  ctx: WorkflowContext,
) {
  if (!(await stillRunning(ref, runId, ctx.fold))) return;
  const { worktree = "" } = issue;
  if (!finished) {
    await ctx.emit(
      ended(ref, { outcome: "failed", output: "Claude exited before its turn ended." }),
    );
    return;
  }
  if (session.kind !== "rebase") {
    await ctx.emit(ended(ref, { outcome: "done" }));
    return;
  }
  if (await rebaseInProgress(worktree)) {
    await ctx.emit(
      ended(ref, { outcome: "failed", output: "Claude exited with the rebase in progress." }),
    );
    return;
  }
  await ctx.emit(
    ended(ref, await rebaseOutcome(issue, await ontoOf(workshop, issue, ctx), ctx.emit)),
  );
}

async function check(
  workshop: Workshop,
  issue: Issue,
  ref: StageRef & { stage: "lint" | "test" },
  ctx: WorkflowContext,
) {
  const { worktree = "" } = issue;
  const command = checkOf(workshop, worktree, ref.stage);
  if (!command) {
    await ctx.emit(ended(ref, { outcome: "skipped" }));
    return;
  }
  let log = "";
  try {
    await ctx.execute({
      cwd: worktree,
      command: async ({ runId }) => {
        log = checkLog(runId);
        await ctx.emit(StageRunStarted.create({ ...ref, runId }));
        return checkCommand(workshop, runId, command);
      },
    });
  } catch (error) {
    const output = existsSync(log) ? readFileSync(log, "utf8").trim() : "";
    const reason = error instanceof Error ? error.message : String(error);
    await ctx.emit(
      ended(
        ref,
        { outcome: "failed", output: output || `\`${command}\` failed: ${reason}` },
        output ? log : undefined,
      ),
    );
    return;
  }
  await ctx.emit(ended(ref, { outcome: "done" }));
}

async function commit(
  workshop: Workshop,
  issue: Issue,
  session: Session,
  ref: StageRef,
  ctx: WorkflowContext,
) {
  const { worktree = "" } = issue;
  if (await isClean(worktree)) {
    await ctx.emit(ended(ref, { outcome: "skipped" }));
    return;
  }
  await git(worktree, ["add", "-A"]);
  const prompt = commitPrompt(issueText(issue), workshop.mainBranch);
  const { runId, finished } = await runClaude(
    ref,
    worktree,
    (runId) => [
      workshop.url,
      ...claudeFlags({ ...session.claude, model: "sonnet" }),
      "--session-id",
      runId,
      prompt,
    ],
    undefined,
    ctx,
  );
  if (!(await stillRunning(ref, runId, ctx.fold))) return;
  await ctx.emit(
    ended(
      ref,
      finished
        ? await commitOutcome(worktree, undefined)
        : { outcome: "failed", output: "Claude exited before committing." },
    ),
  );
}

export const stage = (workshop: Workshop) =>
  defineWorkflow({
    name: "stage",
    trigger: StageStarted,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const issue = findIssue(await ctx.fold(issues), payload.issueNum);
      const session = findSession(issue, payload.sessionNum);
      const current = stageOf(session, payload.stage);
      if (!current) return;
      const ref = { issueNum: issue.issueNum, sessionNum: session.sessionNum };
      switch (payload.stage) {
        case "agent":
          return agent(workshop, issue, session, current, payload.prompt, ctx);
        case "lint":
        case "test":
          return check(workshop, issue, { ...ref, stage: payload.stage }, ctx);
        case "commit":
          return commit(workshop, issue, session, { ...ref, stage: "commit" }, ctx);
      }
    },
  });

export const advance = defineWorkflow({
  name: "advance",
  trigger: StageEnded,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { fold, emit, send }) => {
    const { issueNum, sessionNum, stage: name, outcome, output } = payload;
    const issue = findIssue(await fold(issues), issueNum);
    const session = findSession(issue, sessionNum);
    if (outcome === "failed") {
      if (name === "agent" || session.fixes >= ROUNDS || output === undefined) return;
      await send(
        ResumeSession.create({
          issueNum,
          sessionNum,
          prompt: failurePrompt(name, output, payload.log),
          fixing: name,
        }),
        { await: true },
      );
      return;
    }
    const next = STAGES[STAGES.indexOf(name) + 1];
    if (next)
      await emit(
        StageStarted.create({
          issueNum,
          sessionNum,
          stage: next,
          startedAt: new Date().toISOString(),
        }),
      );
  },
});

export const turnEnded = (workshop: Workshop) =>
  defineWorkflow({
    name: "turnEnded",
    trigger: TurnEnded,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => {
      const state = await ctx.fold(issues);
      const found = stageByClaude(state, payload.sessionId);
      const worktree = found?.issue.worktree;
      if (!found || !worktree) return;
      const { issue, session, stage } = found;
      const ref = { issueNum: issue.issueNum, sessionNum: session.sessionNum, stage: stage.name };
      const runId = openClaude(stage);
      if (stage.name === "agent") {
        if (session.kind !== "rebase") {
          await ctx.emit(ended(ref, { outcome: "done" }));
          return;
        }
        if (await rebaseInProgress(worktree)) return;
        const onto = await ontoOf(workshop, issue, ctx);
        await ctx.emit(ended(ref, await rebaseOutcome(issue, onto, ctx.emit)));
        if (runId) await ctx.runs.fail(runId, { reason: "The rebase is over." });
        return;
      }
      if (stage.name !== "commit") return;
      const outcome = await commitOutcome(worktree, payload.message);
      await ctx.emit(ended(ref, outcome));
      if (runId)
        await ctx.runs.fail(runId, {
          reason: outcome.outcome === "done" ? "The work is committed." : "The commit failed.",
        });
    },
  });
