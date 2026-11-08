import { join } from "node:path";
import { defineWorkflow, sh, type StepEnding } from "stelisjs";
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
import { agentOf, findIssue, findSession, issues, stageOf } from "../events/projection.ts";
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
  name: "stage",
  trigger: StageStarted,
  concurrency: { limit: Infinity },
  handler: async ({ payload: { issueNum, stage } }, ctx) => {
    const issue = findIssue(await ctx.fold(issues), issueNum);
    if (!stageOf(issue, stage)) return;
    const { worktree = "" } = issue;
    switch (stage) {
      case "setup":
      case "lint":
      case "test": {
        const command = workshop[stage];
        if (!command) {
          await ctx.emit(
            StageEnded.create({
              issueNum,
              stage,
              outcome: "skipped",
              endedAt: new Date().toISOString(),
            }),
          );
        } else {
          const { exitCode, output } = await ctx.execute({
            cwd: worktree,
            command: async ({ runId }) => {
              await ctx.emit(StageRunStarted.create({ issueNum, stage, runId }));
              return command;
            },
          });
          if (exitCode !== 0) {
            await ctx.emit(
              StageEnded.create({
                issueNum,
                stage,
                outcome: "failed",
                output: output.trim(),
                endedAt: new Date().toISOString(),
              }),
            );
            return;
          }
          await ctx.emit(
            StageEnded.create({
              issueNum,
              stage,
              outcome: "done",
              endedAt: new Date().toISOString(),
            }),
          );
        }
        if (stage === "setup") {
          const issue = findIssue(await ctx.fold(issues), issueNum);
          if (agentOf(issue)) return;
          await ctx.emit(
            SessionStarted.create({
              issueNum,
              sessionNum: 1,
              kind: "implement",
              claude: issue.claude ?? {},
              startedAt: new Date().toISOString(),
            }),
          );
        }
        return;
      }
      case "commit": {
        if (await isClean(worktree)) {
          await ctx.emit(
            StageEnded.create({
              issueNum,
              stage,
              outcome: "skipped",
              endedAt: new Date().toISOString(),
            }),
          );
          return;
        }
        await git(worktree, ["add", "-A"]);
        const prompt = commitPrompt(issueText(issue), workshop.mainBranch);
        const flags = claudeFlags({ ...issue.claude, model: "sonnet" });
        const ending = await ctx.execute({
          cwd: worktree,
          command: async ({ runId }) => {
            await ctx.emit(StageRunStarted.create({ issueNum, stage, runId, sessionId: runId }));
            return claude(workshop.url, ...flags, "--session-id", runId, prompt);
          },
          endOn: (entry, { runId }) => TurnEnded.is(entry) && entry.payload.sessionId === runId,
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
                endedAt: new Date().toISOString(),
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
              endedAt: new Date().toISOString(),
            }),
          );
          return;
        }
        const turn = ending.status === "succeeded" ? ending.entry : undefined;
        const message = turn && TurnEnded.is(turn) ? turn.payload.message : undefined;
        await ctx.emit(
          StageEnded.create({
            issueNum,
            stage,
            outcome: "failed",
            output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
            endedAt: new Date().toISOString(),
          }),
        );
      }
    }
  },
});

export const session = defineWorkflow({
  name: "session",
  trigger: [SessionStarted, SessionResumed],
  concurrency: { limit: Infinity },
  handler: async (event, ctx) => {
    const { issueNum, sessionNum } = event.payload;
    const issue = findIssue(await ctx.fold(issues), issueNum);
    const session = findSession(issue, sessionNum);
    const { worktree = "" } = issue;
    const trunk = workshop.mainBranch;
    const flags = agentFlags(session.claude);
    let onto = session.onto;
    let ending: StepEnding | undefined;
    if (session.sessionId) {
      const sessionId = session.sessionId;
      const prompt = SessionResumed.is(event) ? event.payload.prompt : undefined;
      ending = await ctx.execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await ctx.emit(SessionRunStarted.create({ issueNum, sessionNum, runId, sessionId }));
          const args = prompt === undefined ? [] : [prompt];
          return claude(workshop.url, ...flags, "--resume", sessionId, ...args);
        },
        endOn: (entry) => TurnEnded.is(entry) && entry.payload.sessionId === sessionId,
      });
    } else if (session.kind === "rebase") {
      const { exitCode } = await ctx.execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await ctx.emit(SessionRunStarted.create({ issueNum, sessionNum, runId }));
          return sh`node ${join(workshop.root, "scripts/rebase.ts")} ${trunk}`;
        },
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
              endedAt: new Date().toISOString(),
            }),
          );
          return;
        }
        const target = await rebaseTarget(worktree, trunk);
        ending = await ctx.execute({
          cwd: worktree,
          command: async ({ runId }) => {
            await ctx.emit(
              SessionRunStarted.create({ issueNum, sessionNum, runId, sessionId: runId, onto }),
            );
            const prompt = resolvePrompt(issueText(issue), target);
            return claude(workshop.url, ...flags, "--session-id", runId, prompt);
          },
          endOn: (entry, { runId }) => TurnEnded.is(entry) && entry.payload.sessionId === runId,
        });
      }
    } else {
      const opening =
        session.kind === "implement" ? implementPrompt(issueText(issue)) : session.prompt;
      ending = await ctx.execute({
        cwd: worktree,
        command: async ({ runId }) => {
          await ctx.emit(
            SessionRunStarted.create({ issueNum, sessionNum, runId, sessionId: runId }),
          );
          const args = opening === undefined ? [] : [opening];
          return claude(workshop.url, ...flags, "--session-id", runId, ...args);
        },
        endOn: (entry, { runId }) => TurnEnded.is(entry) && entry.payload.sessionId === runId,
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
            endedAt: new Date().toISOString(),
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
          endedAt: new Date().toISOString(),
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
          endedAt: new Date().toISOString(),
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
        rebasedAt: new Date().toISOString(),
      }),
    );
    await ctx.emit(
      SessionEnded.create({
        issueNum,
        sessionNum,
        outcome: "done",
        endedAt: new Date().toISOString(),
      }),
    );
  },
});
