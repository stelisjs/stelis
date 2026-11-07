import { eventUnion, projection, RunFailed, RunSucceeded } from "stelisjs/events";
import type { z } from "zod";
import type { ClaudeOptions } from "./schema.ts";
import {
  CommitRejected,
  CommitRunStarted,
  CommitStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
  MergeFailed,
  MergeRunStarted,
  MergeStarted,
  PreviewRunStarted,
  PreviewStarted,
  RebaseAborted,
  RebaseRunStarted,
  RebaseStarted,
  ResolutionStarted,
  ResolverRunStarted,
  IssueCommitted,
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueRebased,
  IssueWritten,
  TurnEnded,
} from "./events.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  ImplementationStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  PreviewStarted,
  PreviewRunStarted,
  RebaseStarted,
  RebaseRunStarted,
  ResolutionStarted,
  ResolverRunStarted,
  IssueRebased,
  RebaseAborted,
  CommitStarted,
  CommitRunStarted,
  IssueCommitted,
  CommitRejected,
  MergeStarted,
  MergeRunStarted,
  IssueMerged,
  MergeFailed,
  TurnEnded,
  IssueDeleted,
  RunSucceeded,
  RunFailed,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

export type IssueStatus =
  | "new"
  | "implementing"
  | "implemented"
  | "rebasing"
  | "resolving"
  | "committing"
  | "merging"
  | "merged";

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
}

export interface Preview extends Exit {
  runId?: string;
  running: boolean;
}

export interface Session {
  runId?: string;
  exit?: Exit;
}

export interface Claude extends Session {
  sessionId?: string;
}

export interface Rebase extends Session {
  onto: string;
  sha?: string;
  reason?: string;
  resolver?: Claude;
}

export interface Commit extends Claude {
  sha?: string;
  rejected?: string;
}

export interface Merge extends Session {
  into?: string;
  head?: string;
  sha?: string;
  reason?: string;
}

export interface Issue extends Session {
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
  sessionId?: string;
  finished?: boolean;
  preview?: Preview;
  rebase?: Rebase;
  commit?: Commit;
  merge?: Merge;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
}

export const initial = (): Issues => ({ issues: {}, last: 0 });

function update(state: Issues, issueNum: number, change: (issue: Issue) => Issue): Issues {
  const issue = state.issues[issueNum];
  return issue ? { ...state, issues: { ...state.issues, [issueNum]: change(issue) } } : state;
}

const rebaseWith = (issue: Issue, change: Partial<Rebase>): Issue =>
  issue.rebase ? { ...issue, rebase: { ...issue.rebase, ...change } } : issue;

export const openClaude = (session: Session | undefined) =>
  session?.exit === undefined ? session?.runId : undefined;

export function runsOf(issue: Issue): string[] {
  return [
    openClaude(issue),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.status === "rebasing" ? issue.rebase?.runId : undefined,
    openClaude(issue.rebase?.resolver),
    openClaude(issue.commit),
    issue.status === "merging" ? issue.merge?.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.runId === runId)
    return {
      ...issue,
      status: issue.status === "implementing" ? "implemented" : issue.status,
      finished: issue.finished || exit.finished,
      exit,
    };
  if (issue.preview?.runId === runId)
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  const { rebase } = issue;
  if (rebase?.runId === runId)
    return {
      ...issue,
      status: issue.status === "rebasing" ? "implemented" : issue.status,
      rebase: { ...rebase, exit },
    };
  if (rebase?.resolver?.runId === runId)
    return rebaseWith(issue, { resolver: { ...rebase.resolver, exit } });
  if (issue.merge?.runId === runId)
    return {
      ...issue,
      status: issue.status === "merging" ? "implemented" : issue.status,
      merge: { ...issue.merge, exit },
    };
  return {
    ...issue,
    status: issue.status === "committing" ? "implemented" : issue.status,
    commit: { ...issue.commit, exit },
  };
}

export function reduceIssues(state: Issues, event: IssueEvent): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const issue: Issue = { ...event.payload, status: "new", title: "", prompt: "" };
      return {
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
      return update(state, issueNum, (issue) => ({ ...issue, ...started, status: "implementing" }));
    }
    case "ImplementationReopened": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        status: "implementing",
        runId: undefined,
        finished: undefined,
        exit: undefined,
        rebase: undefined,
        merge: undefined,
      }));
    }
    case "ImplementationRunStarted": {
      const { issueNum, runId, sessionId } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, runId, sessionId }));
    }
    case "PreviewStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { running: true } }));
    }
    case "PreviewRunStarted": {
      const { issueNum, runId } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { runId, running: true } }));
    }
    case "RebaseStarted": {
      const { issueNum, onto } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        status: "rebasing",
        rebase: { onto },
      }));
    }
    case "RebaseRunStarted": {
      const { issueNum, runId } = event.payload;
      return update(state, issueNum, (issue) => rebaseWith(issue, { runId }));
    }
    case "ResolutionStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) =>
        rebaseWith({ ...issue, status: "resolving" }, { resolver: {} }),
      );
    }
    case "ResolverRunStarted": {
      const { issueNum, runId, sessionId } = event.payload;
      return update(state, issueNum, (issue) =>
        rebaseWith(issue, { resolver: { runId, sessionId } }),
      );
    }
    case "IssueRebased": {
      const { issueNum, onto, base, sha } = event.payload;
      return update(state, issueNum, (issue) =>
        rebaseWith({ ...issue, status: "implemented", base }, { onto, sha, reason: undefined }),
      );
    }
    case "RebaseAborted": {
      const { issueNum, reason } = event.payload;
      return update(state, issueNum, (issue) =>
        rebaseWith({ ...issue, status: "implemented" }, { sha: undefined, reason }),
      );
    }
    case "CommitStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, status: "committing", commit: {} }));
    }
    case "CommitRunStarted": {
      const { issueNum, runId, sessionId } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, commit: { runId, sessionId } }));
    }
    case "IssueCommitted": {
      const { issueNum, sha } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, commit: { ...issue.commit, sha } }));
    }
    case "CommitRejected": {
      const { issueNum, output } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        commit: { ...issue.commit, rejected: output },
      }));
    }
    case "MergeStarted": {
      const { issueNum, into } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, status: "merging", merge: { into } }));
    }
    case "MergeRunStarted": {
      const { issueNum, runId } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, merge: { ...issue.merge, runId } }));
    }
    case "IssueMerged": {
      const { issueNum, head, sha } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        status: "merged",
        merge: { ...issue.merge, head, sha },
      }));
    }
    case "MergeFailed": {
      const { issueNum, reason } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        status: "implemented",
        merge: { ...issue.merge, reason },
      }));
    }
    case "TurnEnded": {
      const { sessionId } = event.payload;
      const implementing = Object.values(state.issues).find(
        (issue) => issue.status === "implementing" && issue.sessionId === sessionId,
      );
      return implementing
        ? update(state, implementing.issueNum, (issue) => ({
            ...issue,
            status: "implemented",
            finished: true,
          }))
        : state;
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
        finished: event.type === "stelis.RunSucceeded" || exitCode === 0,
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
