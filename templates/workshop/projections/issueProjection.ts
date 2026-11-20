import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  eventUnion,
  ExecuteCliCommand,
  projection,
  RunFailed,
  RunStarted,
  RunSucceeded,
  SessionTitled,
  sessionTagOf,
  stelisCommands,
  TerminalKeyPressed,
  type Envelope,
} from "stelisjs/events";
import type { GetState } from "stelisjs";
import { z } from "zod";
import {
  ApproveStage,
  CommitIssue,
  RecordScreenshots,
  RunProjectCommand,
  RunIssueSession,
  RunStage,
} from "../commands/commands.ts";
import {
  isAgentStage,
  type IssueUpdate,
  type Sketches,
  type Slide,
  StepResult,
  type ClaudeOptions,
  type StepKind,
  type Workflow,
} from "../events/schema.ts";
import {
  WorktreeCreated,
  IssueCreated,
  IssueStarted,
  IssueDeleted,
  IssueMarkedDone,
  IssueMerged,
  IssueRebased,
  IssueWritten,
  MarkdownUpserted,
  MergeFailed,
  MergeStarted,
  PlanUpserted,
  PreviewStarted,
  SlideAdded,
  SlideDeleted,
  SlideUpdated,
  TurnChangesRecorded,
  WorktreeSnapshotTaken,
} from "../events/events.ts";
import {
  findIssue,
  findTurn,
  runsOf,
  sessionsOf,
  sessionToResume,
  stagesOf,
  UNSTAGED_SESSION,
} from "./issuesSelectors.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  WorktreeCreated,
  IssueStarted,
  RunProjectCommand,
  RunIssueSession,
  RunStage,
  ApproveStage,
  CommitIssue,
  RecordScreenshots,
  PlanUpserted,
  MarkdownUpserted,
  SlideAdded,
  SlideUpdated,
  SlideDeleted,
  CommandHandled,
  CommandFailed,
  CommandRejected,
  IssueRebased,
  PreviewStarted,
  MergeStarted,
  IssueMerged,
  MergeFailed,
  IssueMarkedDone,
  IssueDeleted,
  RunStarted,
  RunSucceeded,
  RunFailed,
  TerminalKeyPressed,
  SessionTitled,
  TurnChangesRecorded,
  WorktreeSnapshotTaken,
  ExecuteCliCommand,
  stelisCommands.RunAgentSession,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

export type IssueStatus = "new" | "open" | "merged" | "done";

export const MERGED = "The issue is merged.";

export const DONE = "The issue is done.";

export function closedReason(issue: IssueCard): string | undefined {
  if (issue.status === "merged") {
    return MERGED;
  }
  return issue.status === "done" ? DONE : undefined;
}

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
  stopped?: boolean;
}

export interface Run {
  runId?: string;
  exit?: Exit;
}

export interface Preview extends Exit {
  runId?: string;
  running: boolean;
}

export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";

export interface IssueStep extends Run {
  stepId: string;
  step: string;
  name?: string;
  kind: StepKind;
  status: StepStatus;
  startedAt: string;
  endedAt?: string;
  prompt?: string;
  claude?: ClaudeOptions;
  sessionId?: string;
  sessionType?: string;
  title?: string;
  session?: string;
  output?: string;
  message?: string;
  sha?: string;
}

export interface Turn extends Run {
  runId: string;
  session: string;
  forStep?: string;
  prompt?: string;
  snapshot?: string;
  changes?: string;
}

export interface Merge extends Run {
  into: string;
  running: boolean;
  head?: string;
  sha?: string;
  reason?: string;
}

export interface PlanVersion {
  time: string;
  plan: string;
}

export interface MarkdownVersion {
  time: string;
  markdown: string;
  sketches: Sketches;
}

export interface Issue {
  issueNum: number;
  createdAt: string;
  modifiedAt: string;
  status: IssueStatus;
  title: string;
  prompt: string;
  branch?: string;
  worktree?: string;
  base?: string;
  claude?: ClaudeOptions;
  workflow?: Workflow;
  interacted?: boolean;
  plans: PlanVersion[];
  documents: MarkdownVersion[];
  slides: Slide[];
  updates: IssueUpdate[];
  steps: IssueStep[];
  turns: Turn[];
  agent?: string;
  at?: string;
  next?: string;
  preview?: Preview;
  merge?: Merge;
}

export type IssueCard = Omit<Issue, "prompt" | "plans" | "documents" | "slides" | "updates">;

interface StepCommand {
  issueNum: number;
  stepId: string;
  stage?: string;
  draft?: IssueStep;
  resuming?: boolean;
  serving?: boolean;
}

interface RunOwner {
  issueNum: number;
  stepId?: string;
  forStep?: string;
  snapshot?: string;
  purpose?: "merge" | "preview";
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
  commands: Record<string, StepCommand>;

  owners: Record<string, RunOwner>;
}

export const initial = (): Issues => ({ issues: {}, last: 0, commands: {}, owners: {} });

function update(state: Issues, issueNum: number, change: (issue: Issue) => Issue): Issues {
  const issue = state.issues[issueNum];
  return issue ? { ...state, issues: { ...state.issues, [issueNum]: change(issue) } } : state;
}

function updateStep(
  state: Issues,
  ref: { issueNum: number; stepId: string },
  change: (step: IssueStep) => IssueStep,
): Issues {
  return update(state, ref.issueNum, (issue) => ({
    ...issue,
    steps: issue.steps.map((step) => (step.stepId === ref.stepId ? change(step) : step)),
  }));
}

function noted(issue: Issue, status: IssueUpdate["status"], envelope: Envelope): Issue {
  const earlier =
    issue.updates.at(-1)?.status === status ? issue.updates.slice(0, -1) : issue.updates;
  return { ...issue, updates: [...earlier, { time: envelope.timestamp.toISOString(), status }] };
}

function resetAfter(issue: Issue, index: number): Issue {
  const later = new Set(
    stagesOf(issue)
      .slice(index + 1)
      .filter((stage) => !isAgentStage(stage))
      .map(({ name }) => name),
  );
  return {
    ...issue,
    steps: issue.steps.map((step) =>
      later.has(step.step) && step.status !== "running"
        ? { ...step, status: "pending" as const, sha: undefined }
        : step,
    ),
  };
}

function moved(issue: Issue, stepId: string, stage: string | undefined): Issue {
  const stages = stagesOf(issue);
  const index = stages.findIndex(({ name }) => name === stage);
  if (index >= 0) {
    return { ...resetAfter(issue, index), at: stepId, next: stages[index]?.onSuccess };
  }
  if (stage !== undefined) {
    return { ...issue, at: stepId };
  }
  const agents = stages.findLastIndex(isAgentStage);
  const waiting = stages.findIndex(({ name }) => name === issue.next);
  const next = waiting >= 0 && waiting <= agents + 1 ? issue.next : stages[agents + 1]?.name;
  return { ...resetAfter(issue, agents), at: stepId, next };
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.preview?.runId === runId) {
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  }
  if (issue.merge?.runId === runId) {
    return { ...issue, merge: { ...issue.merge, exit } };
  }
  return {
    ...issue,
    steps: issue.steps.map((step) => (step.runId === runId ? { ...step, exit } : step)),
    turns: issue.turns.map((turn) => (turn.runId === runId ? { ...turn, exit } : turn)),
  };
}

function starts(
  state: Issues,
  envelope: Envelope,
  issueNum: number,
  details: Pick<IssueStep, "step" | "name" | "kind" | "prompt" | "claude">,
  route: Pick<StepCommand, "stage" | "serving">,
): Issues {
  if (!state.issues[issueNum]) {
    return state;
  }
  const stepId = envelope.id;
  const draft: IssueStep = {
    stepId,
    status: "running",
    startedAt: envelope.timestamp.toISOString(),
    ...details,
  };
  return acts(state, stepId, { issueNum, stepId, draft, ...route });
}

function acts(state: Issues, commandId: string, command: StepCommand): Issues {
  return { ...state, commands: { ...state.commands, [commandId]: command } };
}

function serves(state: Issues, issueNum: number, forStep: string | undefined, session: string) {
  if (forStep === undefined) {
    return state;
  }
  return updateStep(state, { issueNum, stepId: forStep }, (step) => ({ ...step, session }));
}

function activated(state: Issues, commandId: string | undefined): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) {
    return state;
  }
  const { issueNum, stepId, stage, draft, resuming, serving } = command;
  if (!draft && !resuming) {
    return state;
  }
  const settled = acts(state, commandId, { issueNum, stepId });
  const running = draft
    ? update(settled, issueNum, (issue) => ({ ...issue, steps: [...issue.steps, draft] }))
    : updateStep(settled, command, (step) => ({
        ...step,
        status: "running",
        output: undefined,
        endedAt: undefined,
      }));
  if (serving) {
    return running;
  }
  return update(running, issueNum, (issue) => {
    const agent = !draft || draft.kind === "agent" ? stepId : issue.agent;
    return { ...moved(issue, stepId, stage), agent };
  });
}

function ended(
  state: Issues,
  envelope: Envelope,
  commandId: string | undefined,
  end: { rejected: true } | { result?: unknown } | { reason: string },
): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) {
    return state;
  }
  const { [commandId]: _, ...commands } = state.commands;
  if ("rejected" in end || ("reason" in end && command.draft)) {
    return { ...state, commands };
  }
  const next = { ...activated(state, commandId), commands };
  const endedAt = envelope.timestamp.toISOString();
  if ("reason" in end) {
    return updateStep(next, command, (step) => ({
      ...step,
      status: "failed",
      endedAt,
      output: end.reason,
    }));
  }
  const result = StepResult.safeParse(end.result);
  if (!result.success) {
    return next;
  }
  const { outcome, output, sha, message } = result.data;
  return updateStep(next, command, (step) => ({
    ...step,
    status: outcome,
    endedAt,
    output,
    sha,
    message: command.serving ? step.message : message,
  }));
}

function owns(state: Issues, commandId: string | undefined, owner: RunOwner): Issues {
  if (commandId === undefined) {
    return state;
  }
  const owners = { ...state.owners, [commandId]: { ...state.owners[commandId], ...owner } };
  return { ...state, owners };
}

function forgotten(state: Issues, commandId: string): Issues {
  const { [commandId]: _, ...owners } = state.owners;
  return { ...state, owners };
}

function launched(state: Issues, envelope: Envelope): Issues {
  const cause = envelope.causationId;
  if (cause === undefined) {
    return state;
  }
  const command = state.commands[cause];
  const pending = state.owners[cause];
  const owner: RunOwner | undefined = command
    ? { issueNum: command.issueNum, stepId: command.stepId, ...pending }
    : pending;
  return owner ? owns(forgotten(state, cause), envelope.id, owner) : state;
}

function started(state: Issues, runId: string, tags: Record<string, unknown>): Issues {
  const commandId = String(tags["commandId"]);
  const owner = state.owners[commandId];
  if (owner === undefined) {
    return state;
  }
  const next = forgotten(state, commandId);
  const { issueNum, stepId, forStep, snapshot, purpose } = owner;
  switch (purpose) {
    case "merge":
      return update(next, issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, runId } } : issue,
      );
    case "preview":
      return update(next, issueNum, (issue) => ({
        ...issue,
        preview: { runId, running: true },
      }));
  }
  if (stepId === undefined) {
    return next;
  }
  const session = sessionTagOf(tags);
  const running = updateStep(next, { issueNum, stepId }, (step) => ({
    ...step,
    status: "running",
    runId,
    exit: undefined,
    output: undefined,
    ...(session && {
      sessionId: session.id,
      sessionType: step.sessionType ?? session.type,
      claude: {
        model: session.model,
        effort: session.effort,
        permissionMode: session.permissionMode,
      },
    }),
  }));
  const prompt = session?.prompt;
  return update(running, issueNum, (issue) =>
    sessionsOf(issue).some((session) => session.stepId === stepId)
      ? {
          ...issue,
          turns: [...issue.turns, { runId, session: stepId, forStep, prompt, snapshot }],
        }
      : issue,
  );
}

const handedBack = (state: Issues, issueNum: number): Issues =>
  update(state, issueNum, (issue) => ({ ...issue, interacted: undefined }));

const FAILURES = new Set<string>([CommandFailed.name, CommandRejected.name]);

function touched(before: Issues, after: Issues, envelope: Envelope): Issues {
  const modifiedAt = envelope.timestamp.toISOString();
  let issues = after.issues;
  for (const issue of Object.values(after.issues)) {
    if (issue !== before.issues[issue.issueNum]) {
      issues = { ...issues, [issue.issueNum]: { ...issue, modifiedAt } };
    }
  }
  return issues === after.issues ? after : { ...after, issues };
}

export function reduceIssues(state: Issues, event: IssueEvent, envelope: Envelope): Issues {
  const next = FAILURES.has(event.type) ? state : activated(state, envelope.causationId);
  const reduced = reduceEntry(next, event, envelope);
  return reduced.issues === state.issues ? reduced : touched(state, reduced, envelope);
}

function reduceEntry(state: Issues, event: IssueEvent, envelope: Envelope): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const createdAt = envelope.timestamp.toISOString();
      const issue: Issue = {
        ...event.payload,
        createdAt,
        modifiedAt: createdAt,
        status: "new",
        title: "",
        prompt: "",
        plans: [],
        documents: [],
        slides: [],
        updates: [{ time: createdAt, status: "issue created" }],
        steps: [],
        turns: [],
      };
      return {
        ...state,
        issues: { ...state.issues, [issue.issueNum]: issue },
        last: Math.max(state.last, issue.issueNum),
      };
    }
    case "IssueWritten": {
      const { issueNum, prompt, title } = event.payload;
      return update(state, issueNum, (issue) =>
        noted(
          { ...issue, prompt: prompt ?? issue.prompt, title: title ?? issue.title },
          "issue updated",
          envelope,
        ),
      );
    }
    case "WorktreeCreated":
    case "IssueStarted": {
      const { issueNum, ...started } = event.payload;
      const next = started.workflow.stages[0]?.name;
      return update(state, issueNum, (issue) =>
        noted({ ...issue, ...started, status: "open", next }, "issue started", envelope),
      );
    }
    case "RunProjectCommand": {
      const { issueNum, stage = "command" } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "command" }, { stage });
    }
    case "RunIssueSession": {
      const { issueNum, stage, forStep, session } = event.payload;
      const issue = state.issues[issueNum];
      if (!issue) {
        return state;
      }
      const owned =
        stage === undefined && forStep === undefined
          ? state
          : owns(state, envelope.id, { issueNum, forStep });
      const serving = forStep !== undefined;
      const resumed =
        typeof session === "object"
          ? session.stepId
          : sessionToResume(issue, session, stage)?.stepId;
      if (resumed) {
        return serves(
          acts(owned, envelope.id, { issueNum, stepId: resumed, stage, resuming: true, serving }),
          issueNum,
          forStep,
          resumed,
        );
      }
      const claude = { ...issue.claude, ...event.payload.claude };
      const name = event.payload.name ?? issue.steps.find(({ stepId }) => stepId === forStep)?.step;
      const step = stage ?? UNSTAGED_SESSION;
      const { prompt } = event.payload;
      const started = starts(
        owned,
        envelope,
        issueNum,
        { step, name, kind: "agent", prompt, claude },
        { stage, serving },
      );
      return serves(started, issueNum, forStep, envelope.id);
    }
    case "RunStage":
      return handedBack(state, event.payload.issueNum);
    case "ApproveStage": {
      const { issueNum, stage } = event.payload;
      const step = { step: stage, kind: "approval" as const };
      return handedBack(starts(state, envelope, issueNum, step, { stage }), issueNum);
    }
    case "CommitIssue": {
      const { issueNum, stage = "commit" } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "commit" }, { stage });
    }
    case "RecordScreenshots": {
      const { issueNum, stage = "screenshots" } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "screenshots" }, { stage });
    }
    case "stelis.CommandHandled": {
      const { commandId, result } = event.payload;
      return ended(forgotten(state, commandId), envelope, commandId, { result });
    }
    case "stelis.CommandFailed": {
      const { commandId, reason } = event.payload;
      return ended(forgotten(state, commandId), envelope, commandId, { reason });
    }
    case "stelis.CommandRejected": {
      const { commandId } = event.payload;
      return ended(forgotten(state, commandId), envelope, commandId, { rejected: true });
    }
    case "PlanUpserted": {
      const { issueNum, plan } = event.payload;
      const time = envelope.timestamp.toISOString();
      return update(state, issueNum, (issue) =>
        noted(
          { ...issue, plans: [...issue.plans, { time, plan }] },
          issue.plans.length === 0 ? "plan created" : "plan updated",
          envelope,
        ),
      );
    }
    case "MarkdownUpserted": {
      const { issueNum, markdown, sketches } = event.payload;
      const time = envelope.timestamp.toISOString();
      return update(state, issueNum, (issue) =>
        noted(
          { ...issue, documents: [...issue.documents, { time, markdown, sketches }] },
          issue.documents.length === 0 ? "document created" : "document updated",
          envelope,
        ),
      );
    }
    case "SlideAdded": {
      const { issueNum, slide, title, plan, elements } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        slides: issue.slides.toSpliced(slide - 1, 0, { title, plan, elements }),
      }));
    }
    case "SlideUpdated": {
      const { issueNum, slide, title, plan, elements } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        slides: issue.slides.map((shown, at) =>
          at === slide - 1
            ? {
                title: title ?? shown.title,
                plan: plan ?? shown.plan,
                elements: elements ?? shown.elements,
              }
            : shown,
        ),
      }));
    }
    case "SlideDeleted": {
      const { issueNum, slide } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        slides: issue.slides.toSpliced(slide - 1, 1),
      }));
    }
    case "IssueRebased": {
      const { issueNum, base } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, base }));
    }
    case "PreviewStarted": {
      const { issueNum } = event.payload;
      const owned = owns(state, envelope.causationId, { issueNum, purpose: "preview" });
      return update(owned, issueNum, (issue) => ({ ...issue, preview: { running: true } }));
    }
    case "MergeStarted": {
      const { issueNum, into } = event.payload;
      const owned = owns(state, envelope.causationId, { issueNum, purpose: "merge" });
      return update(owned, issueNum, (issue) => ({ ...issue, merge: { into, running: true } }));
    }
    case "WorktreeSnapshotTaken": {
      const { issueNum, snapshot } = event.payload;
      return owns(state, envelope.causationId, { issueNum, snapshot });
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
    case "IssueMarkedDone":
      return update(state, event.payload.issueNum, (issue) => ({ ...issue, status: "done" }));
    case "IssueDeleted": {
      const { [event.payload.issueNum]: _, ...rest } = state.issues;
      return { ...state, issues: rest };
    }
    case "stelis.TerminalKeyPressed": {
      const found = findTurn(state)(event.payload.runId);
      return found
        ? update(state, found.issue.issueNum, (issue) => ({ ...issue, interacted: true }))
        : state;
    }
    case "TurnChangesRecorded": {
      const { runId, changes } = event.payload;
      const found = findTurn(state)(runId);
      if (!found) {
        return state;
      }
      return update(state, found.issue.issueNum, (issue) => ({
        ...issue,
        turns: issue.turns.map((turn) => (turn.runId === runId ? { ...turn, changes } : turn)),
      }));
    }
    case "stelis.ExecuteCliCommand":
    case "stelis.RunAgentSession":
      return launched(state, envelope);
    case "stelis.RunStarted":
      return started(state, event.payload.runId, event.payload.tags);
    case "stelis.SessionTitled": {
      const { sessionId, title } = event.payload;
      const owner = Object.values(state.issues).find((issue) =>
        issue.steps.some((step) => step.sessionId === sessionId),
      );
      return owner
        ? update(state, owner.issueNum, (issue) => ({
            ...issue,
            steps: issue.steps.map((step) =>
              step.sessionId === sessionId ? { ...step, title } : step,
            ),
          }))
        : state;
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      const exitCode = typeof data["exitCode"] === "number" ? data["exitCode"] : undefined;
      const exit: Exit = {
        finished: exitCode === undefined ? event.type === "stelis.RunSucceeded" : exitCode === 0,
        exitCode,
        reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
        ...(data["stopped"] === true ? { stopped: true } : {}),
      };
      const owner = Object.values(state.issues).find((issue) => runsOf(issue).includes(runId));
      return owner ? update(state, owner.issueNum, (issue) => exited(issue, runId, exit)) : state;
    }
  }
}

export interface IssueState extends Issues {
  position: number;
}

const concerns = (issueNum: number, event: IssueEvent) =>
  !("issueNum" in event.payload) || event.payload.issueNum === issueNum;

export function reduceIssue(
  issueNum: number,
  state: IssueState,
  event: IssueEvent,
  envelope: Envelope,
): IssueState {
  const next = concerns(issueNum, event) ? reduceIssues(state, event, envelope) : state;
  return { ...next, position: envelope.position };
}

export const issue = (issueNum: number) =>
  projection(IssueEvent, {
    initial: (): IssueState => ({ ...initial(), position: 0 }),
    reduce: (state: IssueState, event: IssueEvent, envelope: Envelope) =>
      reduceIssue(issueNum, state, event, envelope),
  });

export async function readIssue(getState: GetState, issueNum: number): Promise<Issue> {
  const state = await getState(issue(issueNum));
  return findIssue(state)(issueNum);
}
