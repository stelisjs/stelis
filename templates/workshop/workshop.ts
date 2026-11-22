import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HandlerContext } from "stelisjs";
import { RunIssueSession } from "./commands/commands.ts";
import { IssueRebased, StageEnded, StepEnded } from "./events/events.ts";
import {
  closedReason,
  type Issue,
  type IssueCard,
  type IssueStep,
} from "./projections/issueProjection.ts";
import {
  openClaude,
  sessionName,
  sessionsOf,
} from "./projections/issuesSelectors.ts";
import {
  StepResult,
  type ClaudeOptions,
  type Sketches,
  type StepKind,
} from "./events/schema.ts";
import { mergeBase } from "./git/git.ts";
import { workshop } from "./project.config.ts";
import { readPrompt } from "./prompts.ts";
import type { WorkflowConfig } from "./workflows.ts";

export interface Workshop {
  root: string;
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  port: number;
  uiPort: number;
  url: string;
  db?: string;
  recordings: string[];
  workflows: WorkflowConfig[];
}

const OUTPUT_LIMIT = 20_000;

const excerpt = (output: string) =>
  output.length > OUTPUT_LIMIT ? `…${output.slice(-OUTPUT_LIMIT)}` : output;

export const logFile = (worktree: string, step: string) =>
  join(worktree, ".stelis", "logs", `${step}.log`);

function failed(worktree: string, step: string, output: string) {
  const log = logFile(worktree, step);
  const dir = dirname(log);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  writeFileSync(log, output);
  return { step, log, output: excerpt(output) };
}

export function failurePrompt(
  issue: IssueCard,
  step: string,
  output: string,
): string {
  return readPrompt("failurePrompt", {
    issueNum: String(issue.issueNum),
    mainBranch: workshop.mainBranch,
    ...failed(worktreeOf(issue), step, output),
  });
}

export function branchOf(
  issueNum: number,
  title: string,
): { branch: string; directory: string } {
  const words = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
  if (!words) {
    return { branch: `issue-${issueNum}`, directory: `issue-${issueNum}` };
  }
  const slug = `${issueNum}-${words}`;
  return { branch: `issue/${slug}`, directory: slug };
}

export function worktreeOf(issue: IssueCard): string {
  if (!issue.worktree) {
    throw new Error("The issue has no worktree yet.");
  }
  if (!existsSync(issue.worktree)) {
    throw new Error(`The worktree ${issue.worktree} is gone.`);
  }
  return issue.worktree;
}

export function checkIfIssueIsReady(issue: IssueCard): void {
  if (issue.status === "new") {
    throw new Error("The issue is not started yet.");
  }
  const closed = closedReason(issue);
  if (closed) {
    throw new Error(closed);
  }
}

export function checkIfSlideExists(issue: Issue, slide: number): void {
  if (slide > issue.slides.length) {
    throw new Error(
      `There is no slide ${slide}; the sketch has ${issue.slides.length}.`,
    );
  }
}

export function checkIfWorktreeIsReady(issue: IssueCard): void {
  worktreeOf(issue);
}

export const sessionDirectoryOf = (issue: IssueCard): string =>
  issue.workflow?.worktree === false ? workshop.target : worktreeOf(issue);

const OPENING = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/;
const CLOSING = /^ {0,3}(`{3,}|~{3,})\s*$/;

function sketchNamesIn(markdown: string): string[] {
  const names: string[] = [];
  let open: { fence: string; sketch: boolean; lines: string[] } | undefined;
  for (const line of markdown.split("\n")) {
    if (!open) {
      const opening = OPENING.exec(line);
      if (opening) {
        open = {
          fence: opening[1]!,
          sketch: opening[2] === "excalidraw",
          lines: [],
        };
      }
      continue;
    }
    const closing = CLOSING.exec(line)?.[1];
    if (
      closing &&
      closing[0] === open.fence[0] &&
      closing.length >= open.fence.length
    ) {
      if (open.sketch) {
        names.push(open.lines.join("\n").trim());
      }
      open = undefined;
      continue;
    }
    open.lines.push(line);
  }
  return names;
}

export function sketchesDrawnIn(
  markdown: string,
  sketches: Sketches,
): Sketches {
  const names = sketchNamesIn(markdown);
  const missing = names.filter((name) => !Object.hasOwn(sketches, name));
  if (missing.length > 0) {
    const quoted = missing.map((name) => `"${name}"`).join(", ");
    throw new Error(
      `The markdown draws sketches that are not saved: ${quoted}.`,
    );
  }
  return Object.fromEntries(names.map((name) => [name, sketches[name]!]));
}

export async function endStage(
  ctx: HandlerContext,
  {
    issueNum,
    stepId,
    stage,
  }: { issueNum: number; stepId: string; stage?: string },
  result: StepResult,
): Promise<StepResult> {
  await ctx.emit(StepEnded.create({ issueNum, stepId, ...result }));
  const { outcome, output } = result;
  if (stage !== undefined) {
    await ctx.emit(StageEnded.create({ issueNum, stage, outcome, output }));
  }
  return result;
}

export async function recordRebase(
  ctx: HandlerContext,
  issue: IssueCard,
): Promise<void> {
  const { issueNum, worktree } = issue;
  if (worktree && existsSync(worktree)) {
    const base = await mergeBase(worktree, workshop.mainBranch);
    if (base !== issue.base) {
      await ctx.emit(IssueRebased.create({ issueNum, base }));
    }
  }
}

export async function closeSessions(
  ctx: HandlerContext,
  issue: IssueCard,
): Promise<void> {
  for (const { runId } of sessionsOf(issue)) {
    if (runId) {
      await ctx.kill(runId);
    }
  }
}

export function sessionOf(
  issue: IssueCard,
  stepId: string | undefined,
): IssueStep | undefined {
  if (stepId === undefined) {
    return undefined;
  }
  const session = issue.steps.find((step) => step.stepId === stepId);
  if (!session || session.kind !== "agent") {
    throw new Error("There is no such session.");
  }
  if (!session.sessionId) {
    throw new Error(`${sessionName(issue, session)} has not started Claude.`);
  }
  if (openClaude(session)) {
    throw new Error(
      `Claude is still working in ${sessionName(issue, session)}.`,
    );
  }
  return session;
}

export function servingSession(
  issue: IssueCard,
  kind: StepKind,
  chosen: string | undefined,
): IssueStep | undefined {
  if (chosen === "new") {
    return undefined;
  }
  const last = issue.steps.findLast(
    (step) => step.kind === kind && step.session !== undefined,
  );
  return sessionOf(issue, chosen ?? last?.session);
}

export interface Turn {
  issue: IssueCard;
  session: IssueStep | undefined;
  forStep: string;
  sessionType: string;
  claude?: ClaudeOptions;
  values: Record<string, string>;
}

export async function takeTurn({
  issue,
  session,
  forStep,
  sessionType,
  claude,
  values,
}: Turn): Promise<StepResult | undefined> {
  const { issueNum } = issue;
  const outcome = await RunIssueSession.send({
    issueNum,
    ...(session?.sessionId
      ? {
          session: { stepId: session.stepId, sessionId: session.sessionId },
          claude: session.claude,
        }
      : { claude }),
    sessionType,
    values,
    forStep,
  });
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? "The session did not start.");
  }
  const result = StepResult.safeParse(outcome.result);
  return result.success ? result.data : undefined;
}
