import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineWorkflow, sh } from "stelisjs";
import {
  WorktreeCreated,
  IssueRebased,
  IssueStepEnded,
  IssueStepResumed,
  IssueStepStarted,
} from "../events/events.ts";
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
  handler: async ({ payload }, ctx) => {
    const { issueNum } = payload;
    const stepId = ctx.workflowId;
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

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: "setup" }));

    if (!workshop.setup) {
      await ctx.emit(IssueStepEnded.create({ issueNum, stepId, outcome: "skipped" }));
      return;
    }

    const { exitCode, output } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: workshop.setup,
    });

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome: exitCode === 0 ? "done" : "failed",
        output: exitCode === 0 ? undefined : output.trim(),
      }),
    );
  },
});

export const runProjectCommand = defineWorkflow({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum, command: name } = payload;
    const stepId = ctx.workflowId;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const cwd = worktreeOf(issue);

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: name }));

    const command = workshop[name];
    if (!command) {
      await ctx.emit(IssueStepEnded.create({ issueNum, stepId, outcome: "skipped" }));
      return;
    }

    const { exitCode, output } = await ctx.execute({
      cwd,
      tags: { issueNum, stepId },
      command,
    });

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome: exitCode === 0 ? "done" : "failed",
        output: exitCode === 0 ? undefined : output.trim(),
      }),
    );
  },
});

export const implementIssue = defineWorkflow({
  trigger: ImplementIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum } = payload;
    const stepId = ctx.workflowId;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: "implement", claude }));

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt: implementPrompt(issueText(issue)),
    });
    if (outcome === "stopped") return;

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome,
        output: outcome === "failed" ? "Claude exited before its turn ended." : undefined,
      }),
    );
  },
});

export const startSession = defineWorkflow({
  trigger: StartSession,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum, prompt } = payload;
    const stepId = ctx.workflowId;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: "empty", prompt, claude }));

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt,
    });
    if (outcome === "stopped") return;

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome,
        output: outcome === "failed" ? "Claude exited before its turn ended." : undefined,
      }),
    );
  },
});

export const commitIssue = defineWorkflow({
  trigger: CommitIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum } = payload;
    const stepId = ctx.workflowId;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: "commit" }));

    if (await isClean(worktree)) {
      await ctx.emit(IssueStepEnded.create({ issueNum, stepId, outcome: "skipped" }));
      return;
    }

    await git(worktree, ["add", "-A"]);
    const { outcome, message } = await runAgent(ctx, issue, {
      flags: claudeFlags({ ...issue.claude, model: "sonnet" }),
      tags: { issueNum, stepId },
      prompt: commitPrompt(issueText(issue), workshop.mainBranch),
    });
    if (outcome === "stopped") return;

    if (outcome === "failed") {
      await ctx.emit(
        IssueStepEnded.create({
          issueNum,
          stepId,
          outcome: "failed",
          output: "Claude exited before committing.",
        }),
      );
      return;
    }

    if (!(await isClean(worktree))) {
      await ctx.emit(
        IssueStepEnded.create({
          issueNum,
          stepId,
          outcome: "failed",
          output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
        }),
      );
      return;
    }

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome: "done",
        sha: await revParse(worktree, "HEAD"),
      }),
    );
  },
});

export const rebaseIssue = defineWorkflow({
  trigger: RebaseIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum } = payload;
    const stepId = ctx.workflowId;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    const claude = issue.claude ?? {};
    const trunk = workshop.mainBranch;

    await ctx.emit(IssueStepStarted.create({ issueNum, stepId, step: "rebase", claude }));

    const { exitCode } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: sh`node ${join(workshop.root, "scripts/rebase.ts")} ${trunk}`,
    });

    const onto = exitCode === 0 ? undefined : await rebaseOnto(worktree);
    if (exitCode !== 0) {
      if (!onto) {
        await ctx.emit(
          IssueStepEnded.create({
            issueNum,
            stepId,
            outcome: "failed",
            output: "The rebase failed.",
          }),
        );
        return;
      }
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
    if (!(await isAncestor(worktree, base, sha))) {
      await ctx.emit(
        IssueStepEnded.create({
          issueNum,
          stepId,
          outcome: "failed",
          output: `The rebase was aborted; the branch is not on ${target}.`,
        }),
      );
      return;
    }

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base, sha }));
    await ctx.emit(IssueStepEnded.create({ issueNum, stepId, outcome: "done" }));
  },
});

export const resumeSession = defineWorkflow({
  trigger: ResumeSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx) => {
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

    await ctx.emit(IssueStepResumed.create({ issueNum, stepId, prompt }));

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      prompt,
      resume: sessionId,
    });
    if (outcome === "stopped") return;

    await ctx.emit(
      IssueStepEnded.create({
        issueNum,
        stepId,
        outcome,
        output: outcome === "failed" ? "Claude exited before its turn ended." : undefined,
      }),
    );
  },
});

export const continueRebase = defineWorkflow({
  trigger: ContinueRebase,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx) => {
    const { issueNum, stepId, sessionId, onto } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");

    await ctx.emit(IssueStepResumed.create({ issueNum, stepId }));

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      resume: sessionId,
    });
    if (outcome === "stopped") return;

    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, workshop.mainBranch);
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, onto, sha))) {
      await ctx.emit(
        IssueStepEnded.create({
          issueNum,
          stepId,
          outcome: "failed",
          output: `The rebase was aborted; the branch is not on ${target}.`,
        }),
      );
      return;
    }

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base: onto, sha }));
    await ctx.emit(IssueStepEnded.create({ issueNum, stepId, outcome: "done" }));
  },
});
