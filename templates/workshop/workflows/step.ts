import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import { IssueRebased, WorktreeCreated } from "../events/events.ts";
import {
  CommitIssue,
  ContinueRebase,
  ImplementIssue,
  RebaseIssue,
  ResumeSession,
  RunProjectCommand,
  SetupWorktree,
  StartSession,
} from "../commands/commands.ts";
import { issues } from "../events/projection.ts";
import { StepResult } from "../events/schema.ts";
import {
  addWorktree,
  git,
  isAncestor,
  isClean,
  rebaseInProgress,
  rebaseOnto,
  rebaseTarget,
  revParse,
} from "../git/git.ts";
import {
  agentFlags,
  claudeFlags,
  commitPrompt,
  failurePrompt,
  implementPrompt,
  issueText,
  LOG_DIR,
  resolvePrompt,
  slugOf,
} from "../workshop.ts";
import { workshop } from "../project.config.ts";
import { checkIfIssueIsReady, checkIfWorktreeIsReady, runAgent, worktreeOf } from "./run.ts";

export const setupWorktree = defineWorkflow({
  trigger: SetupWorktree,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    if (issue.status !== "new") throw new Error("The issue is already being implemented.");
    const title = payload.title ?? issue.title;
    if (!title && !payload.prompt.trim())
      throw new Error("Give the issue a title or a description.");

    const slug = slugOf(issueNum, title);
    const branch = `issue/${slug}`;
    const worktree = join(workshop.worktreeRoot, slug);
    await addWorktree(workshop.target, worktree, branch, workshop.mainBranch);
    await ctx.emit(
      WorktreeCreated.create({
        issueNum,
        prompt: payload.prompt,
        title,
        branch,
        worktree,
        base: await revParse(workshop.target, workshop.mainBranch),
        claude: payload.claude,
      }),
    );

    if (!workshop.setup) return { outcome: "skipped" };

    const { exitCode, output } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: workshop.setup,
    });

    return exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() };
  },
});

export const runProjectCommand = defineWorkflow({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, command: name } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const cwd = worktreeOf(issue);

    const command = workshop[name];
    if (!command) return { outcome: "skipped" };

    const { exitCode, output } = await ctx.execute({
      cwd,
      tags: { issueNum, stepId },
      command,
    });

    return exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() };
  },
});

export const implementIssue = defineWorkflow({
  trigger: ImplementIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt: implementPrompt(issueText(issue)),
    });
    if (outcome === "stopped") return;

    return outcome === "done"
      ? { outcome }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});

export const startSession = defineWorkflow({
  trigger: StartSession,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, prompt } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt,
    });
    if (outcome === "stopped") return;

    return outcome === "done"
      ? { outcome }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});

export const commitIssue = defineWorkflow({
  trigger: CommitIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);

    if (await isClean(worktree)) return { outcome: "skipped" };

    await git(worktree, ["add", "-A"]);
    const { outcome, message } = await runAgent(ctx, issue, {
      flags: claudeFlags({ ...issue.claude, model: "sonnet" }),
      tags: { issueNum, stepId },
      prompt: commitPrompt(issueText(issue), workshop.mainBranch),
    });
    if (outcome === "stopped") return;

    if (outcome === "failed")
      return { outcome: "failed", output: "Claude exited before committing." };

    if (!(await isClean(worktree)))
      return {
        outcome: "failed",
        output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
      };

    return { outcome: "done", sha: await revParse(worktree, "HEAD") };
  },
});

export const rebaseIssue = defineWorkflow({
  trigger: RebaseIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  result: StepResult,
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    const claude = issue.claude ?? {};
    const trunk = workshop.mainBranch;

    const { exitCode } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: sh`node ${join(workshop.root, "scripts/rebase.ts")} ${trunk}`,
    });

    const onto = exitCode === 0 ? undefined : await rebaseOnto(worktree);
    if (exitCode !== 0) {
      if (!onto) return { outcome: "failed", output: "The rebase failed." };
      const { outcome } = await runAgent(ctx, issue, {
        flags: agentFlags(claude),
        tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId, onto }),
        prompt: resolvePrompt(issueText(issue), await rebaseTarget(worktree, trunk)),
      });
      if (outcome === "stopped") return;
    }

    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, trunk);
    const base = onto ?? (await revParse(worktree, target));
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, base, sha)))
      return {
        outcome: "failed",
        output: `The rebase was aborted; the branch is not on ${target}.`,
      };

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base, sha }));
    return { outcome: "done" };
  },
});

export const resumeSession = defineWorkflow({
  trigger: ResumeSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  result: StepResult,
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId, failure } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    let { prompt } = payload;
    if (prompt === undefined && failure) {
      const log = join(LOG_DIR, `${issueNum}-${failure.step}.log`);
      mkdirSync(LOG_DIR, { recursive: true });
      writeFileSync(log, failure.output);
      prompt = failurePrompt(failure.step, failure.output, log);
    }

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      prompt,
      resume: sessionId,
    });
    if (outcome === "stopped") return;

    return outcome === "done"
      ? { outcome }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});

export const continueRebase = defineWorkflow({
  trigger: ContinueRebase,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  result: StepResult,
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId, onto } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      resume: sessionId,
    });
    if (outcome === "stopped") return;

    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, workshop.mainBranch);
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, onto, sha)))
      return {
        outcome: "failed",
        output: `The rebase was aborted; the branch is not on ${target}.`,
      };

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base: onto, sha }));
    return { outcome: "done" };
  },
});
