import { eventUnion, projection, RunFailed, RunSucceeded } from "stelisjs/events";
import type { z } from "zod";
import type { ClaudeOptions, SessionKind, StageName } from "./schema.ts";
import {
  ImplementationStarted,
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueRebased,
  IssueWritten,
  MergeChecked,
  MergeFailed,
  MergeRunStarted,
  MergeStarted,
  PreviewRunStarted,
  PreviewStarted,
  SessionStarted,
  StageEnded,
  StageRunStarted,
  StageStarted,
  TrunkMoved,
} from "./events.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  ImplementationStarted,
  SessionStarted,
  StageStarted,
  StageRunStarted,
  StageEnded,
  IssueRebased,
  PreviewStarted,
  PreviewRunStarted,
  TrunkMoved,
  MergeChecked,
  MergeStarted,
  MergeRunStarted,
  IssueMerged,
  MergeFailed,
  IssueDeleted,
  RunSucceeded,
  RunFailed,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

export const STAGES: readonly StageName[] = ["agent", "lint", "test", "commit"];

export const ROUNDS = 3;

export type IssueStatus = "new" | "open" | "merged";

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
}

export interface Run {
  runId?: string;
  exit?: Exit;
}

export interface Preview extends Exit {
  runId?: string;
  running: boolean;
}

export type StageStatus = "pending" | "running" | "done" | "failed" | "skipped";

export interface Stage extends Run {
  name: StageName;
  status: StageStatus;
  attempts: number;
  sessionId?: string;
  output?: string;
  log?: string;
  sha?: string;
}

export interface Session {
  sessionNum: number;
  kind: SessionKind;
  prompt?: string;
  claude: ClaudeOptions;
  startedAt: string;
  stages: Stage[];
  fixes: number;
}

export type SessionStatus = "running" | "failed" | "done";

export interface MergeCheck {
  onto: string;
  sha: string;
  head: string;
  mergeable: boolean;
}

export interface Merge extends Run {
  into: string;
  running: boolean;
  head?: string;
  sha?: string;
  reason?: string;
}

export interface Issue {
  issueNum: number;
  createdAt: string;
  status: IssueStatus;
  title: string;
  prompt: string;
  parent?: number;
  branch?: string;
  worktree?: string;
  base?: string;
  claude?: ClaudeOptions;
  sessions: Record<number, Session>;
  preview?: Preview;
  mergeCheck?: MergeCheck;
  merge?: Merge;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
  trunk?: string;
}

export const initial = (): Issues => ({ issues: {}, last: 0 });

function update(state: Issues, issueNum: number, change: (issue: Issue) => Issue): Issues {
  const issue = state.issues[issueNum];
  return issue ? { ...state, issues: { ...state.issues, [issueNum]: change(issue) } } : state;
}

function updateStage(
  state: Issues,
  ref: { issueNum: number; sessionNum: number; stage: StageName },
  change: (stage: Stage, index: number) => Stage,
): Issues {
  return update(state, ref.issueNum, (issue) => {
    const session = issue.sessions[ref.sessionNum];
    if (!session) return issue;
    const stages = session.stages.map((stage, index) =>
      stage.name === ref.stage ? change(stage, index) : stage,
    );
    return { ...issue, sessions: { ...issue.sessions, [ref.sessionNum]: { ...session, stages } } };
  });
}

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const stageOf = (session: Session, name: StageName) =>
  session.stages.find((stage) => stage.name === name);

export const sessionsOf = (issue: Issue): Session[] =>
  Object.values(issue.sessions).sort((a, b) => a.sessionNum - b.sessionNum);

export const latestSession = (issue: Issue): Session | undefined => sessionsOf(issue).at(-1);

export function sessionStatus(session: Session): SessionStatus {
  if (session.stages.some((stage) => stage.status === "running" || stage.status === "pending"))
    return session.stages.some((stage) => stage.status === "failed") ? "failed" : "running";
  return session.stages.some((stage) => stage.status === "failed") ? "failed" : "done";
}

export const currentStage = (session: Session): Stage | undefined =>
  session.stages.find((stage) => stage.status !== "done" && stage.status !== "skipped");

export const runningSession = (issue: Issue): Session | undefined =>
  sessionsOf(issue).find((session) => sessionStatus(session) === "running");

export function runsOf(issue: Issue): string[] {
  return [
    ...sessionsOf(issue).flatMap((session) => session.stages.map(openClaude)),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.merge?.running ? issue.merge.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

export interface StageLocation {
  issue: Issue;
  session: Session;
  stage: Stage;
}

export function stageByRun(state: Issues, runId: string): StageLocation | undefined {
  for (const issue of Object.values(state.issues))
    for (const session of Object.values(issue.sessions))
      for (const stage of session.stages)
        if (stage.runId === runId) return { issue, session, stage };
  return undefined;
}

export function stageByClaude(state: Issues, sessionId: string): StageLocation | undefined {
  for (const issue of Object.values(state.issues))
    for (const session of Object.values(issue.sessions))
      for (const stage of session.stages)
        if (stage.sessionId === sessionId && stage.status === "running")
          return { issue, session, stage };
  return undefined;
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.preview?.runId === runId)
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  if (issue.merge?.runId === runId) return { ...issue, merge: { ...issue.merge, exit } };
  const sessions = Object.fromEntries(
    Object.entries(issue.sessions).map(([key, session]) => [
      key,
      {
        ...session,
        stages: session.stages.map((stage) => (stage.runId === runId ? { ...stage, exit } : stage)),
      },
    ]),
  );
  return { ...issue, sessions };
}

export function reduceIssues(state: Issues, event: IssueEvent): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const issue: Issue = { ...event.payload, status: "new", title: "", prompt: "", sessions: {} };
      return {
        ...state,
        issues: { ...state.issues, [issue.issueNum]: issue },
        last: Math.max(state.last, issue.issueNum),
      };
    }
    case "IssueWritten": {
      const { issueNum, prompt, title } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, prompt, title }));
    }
    case "ImplementationStarted": {
      const { issueNum, startedAt: _, ...started } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, ...started, status: "open" }));
    }
    case "SessionStarted": {
      const { issueNum, sessionNum, kind, prompt, claude, startedAt } = event.payload;
      const session: Session = {
        sessionNum,
        kind,
        prompt,
        claude,
        startedAt,
        stages: STAGES.map((name) => ({ name, status: "pending", attempts: 0 })),
        fixes: 0,
      };
      return update(state, issueNum, (issue) => ({
        ...issue,
        sessions: { ...issue.sessions, [sessionNum]: session },
      }));
    }
    case "StageStarted": {
      const { issueNum, sessionNum, stage: name, fixing } = event.payload;
      return update(state, issueNum, (issue) => {
        const session = issue.sessions[sessionNum];
        if (!session) return issue;
        const at = STAGES.indexOf(name);
        const stages = session.stages.map((stage, index) =>
          index === at
            ? {
                ...stage,
                status: "running" as const,
                attempts: stage.attempts + 1,
                output: undefined,
              }
            : index > at
              ? { ...stage, status: "pending" as const, sha: undefined }
              : stage,
        );
        const fixes = name !== "agent" ? session.fixes : fixing ? session.fixes + 1 : 0;
        return {
          ...issue,
          sessions: { ...issue.sessions, [sessionNum]: { ...session, stages, fixes } },
        };
      });
    }
    case "StageRunStarted": {
      const { runId, sessionId } = event.payload;
      return updateStage(state, event.payload, (stage) => ({
        ...stage,
        status: "running",
        runId,
        exit: undefined,
        sessionId: sessionId ?? stage.sessionId,
      }));
    }
    case "StageEnded": {
      const { outcome, output, log, sha } = event.payload;
      return updateStage(state, event.payload, (stage) => ({
        ...stage,
        status: outcome,
        output,
        log,
        sha,
      }));
    }
    case "IssueRebased": {
      const { issueNum, base } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, base }));
    }
    case "PreviewStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { running: true } }));
    }
    case "PreviewRunStarted": {
      const { issueNum, runId } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { runId, running: true } }));
    }
    case "TrunkMoved":
      return { ...state, trunk: event.payload.sha };
    case "MergeChecked": {
      const { issueNum, checkedAt: _, ...mergeCheck } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, mergeCheck }));
    }
    case "MergeStarted": {
      const { issueNum, into } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, merge: { into, running: true } }));
    }
    case "MergeRunStarted": {
      const { issueNum, runId } = event.payload;
      return update(state, issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, runId } } : issue,
      );
    }
    case "IssueMerged": {
      const { issueNum, head, sha } = event.payload;
      return update(state, issueNum, (issue) =>
        issue.merge
          ? { ...issue, status: "merged", merge: { ...issue.merge, running: false, head, sha } }
          : issue,
      );
    }
    case "MergeFailed": {
      const { issueNum, reason } = event.payload;
      return update(state, issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, running: false, reason } } : issue,
      );
    }
    case "IssueDeleted": {
      const { [event.payload.issueNum]: _, ...rest } = state.issues;
      return { ...state, issues: rest };
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      const exitCode = typeof data["exitCode"] === "number" ? data["exitCode"] : undefined;
      const exit: Exit = {
        finished: exitCode === undefined ? event.type === "stelis.RunSucceeded" : exitCode === 0,
        exitCode,
        reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
      };
      const owner = Object.values(state.issues).find((issue) => runsOf(issue).includes(runId));
      return owner ? update(state, owner.issueNum, (issue) => exited(issue, runId, exit)) : state;
    }
  }
}

export const issues = projection(IssueEvent, { initial, reduce: reduceIssues });

export function findIssue(state: Issues, issueNum: number): Issue {
  const issue = state.issues[issueNum];
  if (!issue) throw new Error(`There is no issue #${issueNum}.`);
  return issue;
}

export function findSession(issue: Issue, sessionNum: number): Session {
  const session = issue.sessions[sessionNum];
  if (!session) throw new Error(`Issue #${issue.issueNum} has no session ${sessionNum}.`);
  return session;
}

export const byCreation = (a: Issue, b: Issue) => a.createdAt.localeCompare(b.createdAt);

export const subIssuesOf = (state: Issues, issueNum: number) =>
  Object.values(state.issues).filter((issue) => issue.parent === issueNum);

export function mergesInto(
  state: Issues,
  issue: Issue,
): { branch: string; checkout: string } | undefined {
  const parent = issue.parent ? state.issues[issue.parent] : undefined;
  return parent?.branch && parent.worktree && parent.status !== "merged"
    ? { branch: parent.branch, checkout: parent.worktree }
    : undefined;
}
