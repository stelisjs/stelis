import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HandlerContext, RunSessionOptions, SessionEnd, SessionTypeDef } from "stelisjs";
import { ResumeSession, StartSession, UpsertPlan } from "./commands/commands.ts";
import { IssueRebased, StageEnded } from "./events/events.ts";
import type { Issue, IssueStep } from "./projections/issuesProjection.ts";
import { openClaude, sessionName, sessionsOf } from "./projections/issuesSelectors.ts";
import { StepResult } from "./events/schema.ts";
import { mergeBase, snapshot } from "./git/git.ts";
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
  db: string;
  workflows: WorkflowConfig[];
}

export const LOG_DIR = join(tmpdir(), "stelis-workshop");

const OUTPUT_LIMIT = 20_000;

const excerpt = (output: string) =>
  output.length > OUTPUT_LIMIT ? `…${output.slice(-OUTPUT_LIMIT)}` : output;

export interface Failure {
  step: string;
  output: string;
}

function failed(issueNum: number, step: string, output: string) {
  const log = join(LOG_DIR, `${issueNum}-${step}.log`);
  mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(log, output);
  return { step, log, output: excerpt(output) };
}

export function sessionPrompt(
  issueNum: number,
  { prompt, failure }: { prompt?: string; failure?: Failure },
): string | undefined {
  if (prompt !== undefined || !failure) {
    return prompt;
  }
  return readPrompt("failurePrompt", {
    issueNum: String(issueNum),
    ...failed(issueNum, failure.step, failure.output),
  });
}

export function failurePrompt(issue: Issue, step: string, output: string): string {
  return readPrompt("failurePrompt", {
    issueNum: String(issue.issueNum),
    mainBranch: workshop.mainBranch,
    ...failed(issue.issueNum, step, output),
  });
}

export const issueText = ({ title, prompt }: { title: string; prompt: string }) =>
  !title ? prompt : prompt.trim() ? `# ${title}\n\n${prompt}` : title;

export function branchOf(issueNum: number, title: string): { branch: string; directory: string } {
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

export function worktreeOf(issue: Issue): string {
  if (!issue.worktree) {
    throw new Error("The issue has no worktree yet.");
  }
  if (!existsSync(issue.worktree)) {
    throw new Error(`The worktree ${issue.worktree} is gone.`);
  }
  return issue.worktree;
}

export function checkIfIssueIsReady(issue: Issue): void {
  if (issue.status === "new") {
    throw new Error("The issue is not started yet.");
  }
  if (issue.status === "merged") {
    throw new Error("The issue is merged.");
  }
}

export function checkIfWorktreeIsReady(issue: Issue): void {
  worktreeOf(issue);
}

export async function endStage(
  ctx: HandlerContext,
  { issueNum, stage }: { issueNum: number; stage?: string },
  result: StepResult,
): Promise<StepResult> {
  const { outcome, output } = result;
  if (stage !== undefined) {
    await ctx.emit(StageEnded.create({ issueNum, stage, outcome, output }));
  }
  return result;
}

export async function recordRebase(ctx: HandlerContext, issue: Issue): Promise<void> {
  const { issueNum, worktree } = issue;
  if (worktree && existsSync(worktree)) {
    const base = await mergeBase(worktree, workshop.mainBranch);
    if (base !== issue.base) {
      await ctx.emit(IssueRebased.create({ issueNum, base }));
    }
  }
}

export interface IssueSession extends Omit<RunSessionOptions, "title" | "cwd" | "tags"> {
  tags: { issueNum: number; stepId: string; forStep?: string };
}

export async function runIssueSession(
  ctx: HandlerContext,
  issue: Issue,
  type: SessionTypeDef,
  { tags, ...options }: IssueSession,
): Promise<SessionEnd> {
  const cwd = worktreeOf(issue);
  const start = await snapshot(cwd).catch(() => undefined);
  const end = await ctx.runSession(type, {
    ...options,
    cwd,
    title: `${issue.issueNum} ${issue.title}`,
    tags: { ...tags, snapshot: start },
  });
  if (end.outcome !== "done") {
    return end;
  }
  await recordRebase(ctx, issue);
  const { entry } = end;
  return entry && UpsertPlan.is(entry) ? { ...end, message: entry.payload.plan } : end;
}

export async function closeSessions(ctx: HandlerContext, issue: Issue): Promise<void> {
  for (const { runId } of sessionsOf(issue)) {
    if (runId) {
      await ctx.kill(runId);
    }
  }
}

export function sessionOf(issue: Issue, stepId: string | undefined): IssueStep | undefined {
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
    throw new Error(`Claude is still working in ${sessionName(issue, session)}.`);
  }
  return session;
}

export interface Turn {
  issue: Issue;
  session: IssueStep | undefined;
  forStep: string;
  sessionType: string;
  values: Record<string, string>;
}

export async function takeTurn(
  ctx: HandlerContext,
  { issue, session, forStep, sessionType, values }: Turn,
): Promise<StepResult | undefined> {
  const { issueNum } = issue;
  const outcome = await ctx.sendCommand(
    session?.sessionId
      ? ResumeSession.create({
          issueNum,
          stepId: session.stepId,
          sessionId: session.sessionId,
          claude: session.claude,
          sessionType,
          values,
          forStep,
        })
      : StartSession.create({ issueNum, sessionType, values, forStep }),
  );
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? "The session did not start.");
  }
  const result = StepResult.safeParse(outcome.result);
  return result.success ? result.data : undefined;
}
