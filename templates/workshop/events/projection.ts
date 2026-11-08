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
  SessionEnded,
  SessionResumed,
  SessionRunStarted,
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
  SessionResumed,
  SessionRunStarted,
  SessionEnded,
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

export const STAGES: readonly StageName[] = ["setup", "lint", "test", "commit"];

export type Phase = StageName | "agent";

export const PHASES: readonly Phase[] = ["setup", "agent", "lint", "test", "commit"];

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

export type SessionStatus = "running" | "done" | "failed";

export interface Session extends Run {
  sessionNum: number;
  kind: SessionKind;
  prompt?: string;
  claude: ClaudeOptions;
  startedAt: string;
  status: SessionStatus;
  sessionId?: string;
  onto?: string;
  output?: string;
}

export interface Position {
  phase: Phase;
  status: StageStatus;
}

export type Progress = "running" | "failed" | "waiting" | "done";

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
  branch?: string;
  worktree?: string;
  base?: string;
  claude?: ClaudeOptions;
  stages: Stage[];
  sessions: Record<number, Session>;
  lastSessionNum?: number;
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
  ref: { issueNum: number; stage: StageName },
  change: (stage: Stage) => Stage,
): Issues {
  return update(state, ref.issueNum, (issue) => ({
    ...issue,
    stages: issue.stages.map((stage) => (stage.name === ref.stage ? change(stage) : stage)),
  }));
}

function updateSession(
  state: Issues,
  ref: { issueNum: number; sessionNum: number },
  change: (session: Session) => Session,
): Issues {
  return update(state, ref.issueNum, (issue) => {
    const session = issue.sessions[ref.sessionNum];
    return session
      ? { ...issue, sessions: { ...issue.sessions, [ref.sessionNum]: change(session) } }
      : issue;
  });
}

function resetAfter(issue: Issue, phase: Phase): Issue {
  const at = PHASES.indexOf(phase);
  return {
    ...issue,
    stages: issue.stages.map((stage) =>
      PHASES.indexOf(stage.name) > at && stage.status !== "running"
        ? { ...stage, status: "pending" as const, sha: undefined }
        : stage,
    ),
  };
}

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const stageOf = (issue: Issue, name: StageName) =>
  issue.stages.find((stage) => stage.name === name);

export const sessionsOf = (issue: Issue): Session[] =>
  Object.values(issue.sessions).sort((a, b) => a.sessionNum - b.sessionNum);

const KIND_NAMES: Record<SessionKind, string> = {
  implement: "Implement",
  empty: "Session",
  rebase: "Rebase",
};

export function sessionName(issue: Issue, session: Session): string {
  const name = KIND_NAMES[session.kind];
  const nth = sessionsOf(issue).filter(
    (other) => other.kind === session.kind && other.sessionNum <= session.sessionNum,
  ).length;
  return nth > 1 ? `${name} (${nth})` : name;
}

export const newSessionNum = (issue: Issue) =>
  Math.max(0, ...Object.keys(issue.sessions).map(Number)) + 1;

export const agentOf = (issue: Issue): Session | undefined =>
  issue.lastSessionNum === undefined ? undefined : issue.sessions[issue.lastSessionNum];

export const runningSession = (issue: Issue): Session | undefined =>
  sessionsOf(issue).find((session) => session.status === "running");

export const claudeSessionOf = (issue: Issue): Session | undefined =>
  [agentOf(issue), ...sessionsOf(issue).reverse()].find((session) => session?.sessionId);

export function positions(issue: Issue): Position[] {
  return PHASES.flatMap((phase): Position[] => {
    if (phase === "agent") return [{ phase, status: agentOf(issue)?.status ?? "pending" }];
    const stage = stageOf(issue, phase);
    return stage ? [{ phase, status: stage.status }] : [];
  });
}

const live = (issue: Issue, { phase, status }: Position) =>
  status === "running" ||
  (phase === "setup" && (status === "done" || status === "skipped") && !agentOf(issue));

function locate(issue: Issue) {
  const all = positions(issue);
  const running = all.find((position) => live(issue, position));
  const current = running ?? all.findLast((position) => position.status !== "pending") ?? all[0]!;
  return { current, running, next: running ? undefined : all[all.indexOf(current) + 1]?.phase };
}

export const currentPhase = (issue: Issue): Position => locate(issue).current;

export const runningPhase = (issue: Issue): Position | undefined => locate(issue).running;

export const nextPhase = (issue: Issue): Phase | undefined => locate(issue).next;

export function progress(issue: Issue): Progress {
  const { current, running, next } = locate(issue);
  if (running) return "running";
  if (current.status === "failed") return "failed";
  return next ? "waiting" : "done";
}

export function stillRunning(issue: Issue): string | undefined {
  const session = runningSession(issue);
  if (session) return `${sessionName(issue, session)} is still running.`;
  const stage = issue.stages.find((stage) => stage.status === "running");
  if (stage) return `The ${stage.name} stage is still running.`;
  const running = runningPhase(issue);
  return running ? `The ${running.phase} stage is still running.` : undefined;
}

export function committed(issue: Issue): boolean {
  const commit = stageOf(issue, "commit");
  return !commit || commit.status === "done" || commit.status === "skipped";
}

export const needsRebase = (issue: Issue) =>
  issue.status === "open" && issue.mergeCheck?.mergeable === false;

export function runsOf(issue: Issue): string[] {
  return [
    ...sessionsOf(issue).map(openClaude),
    ...issue.stages.map(openClaude),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.merge?.running ? issue.merge.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

export type ClaudeOwner =
  | { issue: Issue; session: Session; stage?: undefined }
  | { issue: Issue; stage: Stage; session?: undefined };

export function claudeOwner(state: Issues, sessionId: string): ClaudeOwner | undefined {
  for (const issue of Object.values(state.issues)) {
    for (const session of Object.values(issue.sessions))
      if (session.sessionId === sessionId && session.status === "running")
        return { issue, session };
    for (const stage of issue.stages)
      if (stage.sessionId === sessionId && stage.status === "running") return { issue, stage };
  }
  return undefined;
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.preview?.runId === runId)
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  if (issue.merge?.runId === runId) return { ...issue, merge: { ...issue.merge, exit } };
  const sessions = Object.fromEntries(
    Object.entries(issue.sessions).map(([key, session]) => [
      key,
      session.runId === runId ? { ...session, exit } : session,
    ]),
  );
  const stages = issue.stages.map((stage) => (stage.runId === runId ? { ...stage, exit } : stage));
  return { ...issue, sessions, stages };
}

export function reduceIssues(state: Issues, event: IssueEvent): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const issue: Issue = {
        ...event.payload,
        status: "new",
        title: "",
        prompt: "",
        stages: STAGES.map((name) => ({ name, status: "pending", attempts: 0 })),
        sessions: {},
      };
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
      const session: Session = { sessionNum, kind, prompt, claude, startedAt, status: "running" };
      return update(state, issueNum, (issue) => ({
        ...resetAfter(issue, "agent"),
        sessions: { ...issue.sessions, [sessionNum]: session },
        lastSessionNum: sessionNum,
      }));
    }
    case "SessionResumed": {
      const { issueNum, sessionNum } = event.payload;
      return update(
        updateSession(state, event.payload, (session) => ({
          ...session,
          status: "running",
          output: undefined,
        })),
        issueNum,
        (issue) => ({ ...resetAfter(issue, "agent"), lastSessionNum: sessionNum }),
      );
    }
    case "SessionRunStarted": {
      const { runId, sessionId, onto } = event.payload;
      return updateSession(state, event.payload, (session) => ({
        ...session,
        status: "running",
        runId,
        exit: undefined,
        sessionId: sessionId ?? session.sessionId,
        onto: onto ?? session.onto,
      }));
    }
    case "SessionEnded": {
      const { outcome, output } = event.payload;
      return updateSession(state, event.payload, (session) => ({
        ...session,
        status: outcome,
        output,
      }));
    }
    case "StageStarted": {
      const { issueNum, stage: name } = event.payload;
      return update(
        updateStage(state, event.payload, (stage) => ({
          ...stage,
          status: "running",
          attempts: stage.attempts + 1,
          output: undefined,
        })),
        issueNum,
        (issue) => resetAfter(issue, name),
      );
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
