import { join } from "node:path";
import { defineWorkflow, sh, type StepEnding } from "stelisjs";
import {
  IssueRebased,
  SessionEnded,
  SessionResumed,
  SessionStarted,
  StageEnded,
  StageStarted,
} from "../events/events.ts";
import { EndTurn } from "../commands/commands.ts";
import { issues, stageOf } from "../events/projection.ts";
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
  implementPrompt,
  issueText,
  resolvePrompt,
} from "../workshop.ts";
import { workshop } from "../project.config.ts";

export const stage = defineWorkflow({
  trigger: StageStarted,
  where: ({ payload }) => payload.stage !== "commit",
  concurrency: { limit: Infinity },
  handler: async ({ payload: { issueNum, stage } }, ctx) => {
    if (stage === "commit") return;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    if (!stageOf(issue, stage)) return;
    const command = workshop[stage];
    if (!command) {
      await ctx.emit(StageEnded.create({ issueNum, stage, outcome: "skipped" }));
      return;
    }
    const { exitCode, output } = await ctx.execute({
      cwd: issue.worktree ?? "",
      tags: { issueNum, stage },
      command,
    });
    await ctx.emit(
      exitCode === 0
        ? StageEnded.create({ issueNum, stage, outcome: "done" })
        : StageEnded.create({ issueNum, stage, outcome: "failed", output: output.trim() }),
    );
  },
});

export const commit = defineWorkflow({
  trigger: StageStarted,
  where: ({ payload }) => payload.stage === "commit",
  concurrency: { limit: Infinity },
  handler: async ({ payload: { issueNum } }, ctx) => {
    const stage = "commit";
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    if (!stageOf(issue, stage)) return;
    const { worktree = "" } = issue;
    if (await isClean(worktree)) {
      await ctx.emit(StageEnded.create({ issueNum, stage, outcome: "skipped" }));
      return;
    }
    await git(worktree, ["add", "-A"]);
    const prompt = commitPrompt(issueText(issue), workshop.mainBranch);
    const flags = claudeFlags({ ...issue.claude, model: "sonnet" });
    const ending = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stage },
      command: ({ runId }) => claude(workshop.url, runId, ...flags, "--session-id", runId, prompt),
      endOn: EndTurn,
    });
    if (ending.status === "failed") {
      if (ending.exitCode === undefined) return;
      if (ending.exitCode !== 0) {
        await ctx.emit(
          StageEnded.create({
            issueNum,
            stage,
            outcome: "failed",
            output: "Claude exited before committing.",
          }),
        );
        return;
      }
    }
    if (await isClean(worktree)) {
      await ctx.emit(
        StageEnded.create({
          issueNum,
          stage,
          outcome: "done",
          sha: await revParse(worktree, "HEAD"),
        }),
      );
      return;
    }
    const message =
      ending.status === "succeeded" ? ending.entry?.payload.last_assistant_message : undefined;
    await ctx.emit(
      StageEnded.create({
        issueNum,
        stage,
        outcome: "failed",
        output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
      }),
    );
  },
});

export const session = defineWorkflow({
  trigger: [SessionStarted, SessionResumed],
  concurrency: { limit: Infinity },
  handler: async (event, ctx) => {
    const { issueNum, sessionNum } = event.payload;
    const { findIssue, findSession } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    const session = findSession(issueNum, sessionNum);
    const { worktree = "" } = issue;
    const trunk = workshop.mainBranch;
    const flags = agentFlags(session.claude);
    let onto = session.onto;
    let ending: StepEnding | undefined;
    if (session.sessionId) {
      const sessionId = session.sessionId;
      const prompt = SessionResumed.is(event) ? event.payload.prompt : undefined;
      const args = prompt === undefined ? [] : [prompt];
      ending = await ctx.execute({
        cwd: worktree,
        tags: { issueNum, sessionNum, sessionId },
        command: ({ runId }) =>
          claude(workshop.url, runId, ...flags, "--resume", sessionId, ...args),
        endOn: EndTurn,
      });
    } else if (session.kind === "rebase") {
      const { exitCode } = await ctx.execute({
        cwd: worktree,
        tags: { issueNum, sessionNum },
        command: sh`node ${join(workshop.root, "scripts/rebase.ts")} ${trunk}`,
      });
      if (exitCode !== 0) {
        onto = await rebaseOnto(worktree);
        if (!onto) {
          await ctx.emit(
            SessionEnded.create({
              issueNum,
              sessionNum,
              outcome: "failed",
              output: "The rebase failed.",
            }),
          );
          return;
        }
        const target = await rebaseTarget(worktree, trunk);
        const prompt = resolvePrompt(issueText(issue), target);
        ending = await ctx.execute({
          cwd: worktree,
          tags: ({ runId }) => ({ issueNum, sessionNum, sessionId: runId, onto }),
          command: ({ runId }) =>
            claude(workshop.url, runId, ...flags, "--session-id", runId, prompt),
          endOn: EndTurn,
        });
      }
    } else {
      const opening =
        session.kind === "implement" ? implementPrompt(issueText(issue)) : session.prompt;
      const args = opening === undefined ? [] : [opening];
      ending = await ctx.execute({
        cwd: worktree,
        tags: ({ runId }) => ({ issueNum, sessionNum, sessionId: runId }),
        command: ({ runId }) =>
          claude(workshop.url, runId, ...flags, "--session-id", runId, ...args),
        endOn: EndTurn,
      });
    }
    if (ending?.status === "failed") {
      if (ending.exitCode === undefined) return;
      if (ending.exitCode !== 0 && session.kind !== "rebase") {
        await ctx.emit(
          SessionEnded.create({
            issueNum,
            sessionNum,
            outcome: "failed",
            output: "Claude exited before its turn ended.",
          }),
        );
        return;
      }
    }
    if (session.kind !== "rebase") {
      await ctx.emit(
        SessionEnded.create({
          issueNum,
          sessionNum,
          outcome: "done",
        }),
      );
      return;
    }
    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, trunk);
    const base = onto ?? (await revParse(worktree, target));
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, base, sha))) {
      await ctx.emit(
        SessionEnded.create({
          issueNum,
          sessionNum,
          outcome: "failed",
          output: `The rebase was aborted; the branch is not on ${target}.`,
        }),
      );
      return;
    }
    await ctx.emit(
      IssueRebased.create({
        issueNum,
        onto: target,
        base,
        sha,
      }),
    );
    await ctx.emit(
      SessionEnded.create({
        issueNum,
        sessionNum,
        outcome: "done",
      }),
    );
  },
});
