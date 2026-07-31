// Every event this project can append. Users declare name + payload; orchid owns
// the envelope (identity, lineage, origin). The record this module exports is the
// registry `config.ts` hands over — nothing outside it can be appended.
//
// Questions from a session to a human are not here: an ask is a task the
// framework ships, so it carries its own reserved events.
import { event } from "event-orchid";
import { z } from "zod";

// A repository and the branch the work happened on — what every event below
// reports, because it is what the tasks take as input.
const onBranch = z.object({
  owner: z.string(),
  repo: z.string(),
  branch: z.string(),
});

// What the github watcher brings in: an issue labeled `orchid`. This is the root
// of a story — everything the issue causes carries this event's correlation.
export const IssueReady = event(
  "IssueReady",
  z.object({
    owner: z.string(),
    repo: z.string(),
    number: z.number(),
    title: z.string(),
  }),
);

// The branch exists and the issue is implemented on it. Trigger of `finishBranch`.
export const BranchImplemented = event("BranchImplemented", onBranch);

export const BranchRebased = event(
  "BranchRebased",
  // The agent fills this in through `orchid success --data`.
  onBranch.extend({ summary: z.string().optional() }),
);

export const LintPassed = event("LintPassed", onBranch);
export const LintFailed = event("LintFailed", onBranch.extend({ reason: z.string() }));

export const TestsPassed = event("TestsPassed", onBranch);
export const TestsFailed = event("TestsFailed", onBranch.extend({ reason: z.string() }));

// A session that could not finish its task, as opposed to a linter or a test
// suite reporting a real result. The branch is optional because the task that
// implements an issue is the one dispatch that does not know it yet.
export const AgentSessionFailed = event(
  "AgentSessionFailed",
  z.object({
    owner: z.string(),
    repo: z.string(),
    branch: z.string().optional(),
    reason: z.string(),
  }),
);

// The two things `finishBranch` announces when it reaches a final state.
export const ReadyForReview = event("ReadyForReview", onBranch);

export const PipelineFailed = event(
  "PipelineFailed",
  // The event that took the machine to `failed`, so the log says which stage lost.
  onBranch.extend({ failedOn: z.string() }),
);
