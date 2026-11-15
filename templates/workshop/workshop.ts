import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sh, type HandlerContext, type StepEnd } from "stelisjs";
import { EndTurn, GetIssue, ResumeSession, StartSession, UpsertPlan } from "./commands/commands.ts";
import { IssueRebased, StageEnded, TurnEnded } from "./events/events.ts";
import type { Issue, IssueStep } from "./projections/issuesProjection.ts";
import { openClaude, sessionName, sessionsOf } from "./projections/issuesSelectors.ts";
import { StepResult, type ClaudeOptions } from "./events/schema.ts";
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

export const SESSION_TOOLS = [GetIssue, UpsertPlan];

export const claude = (url: string, runId: string, ...args: string[]) =>
  sh`claude --mcp-config ${JSON.stringify({
    mcpServers: {
      workshop: { type: "http", url: `${url}/mcp`, headers: { "X-Stelis-Run-Id": runId } },
    },
  })} --settings ${JSON.stringify({
    hooks: {
      Stop: [
        { hooks: [{ type: "http", url: `${url}/api/runs/${runId}/commands/${EndTurn.name}` }] },
      ],
    },
    permissions: { allow: SESSION_TOOLS.map((tool) => `mcp__workshop__${tool.name}`) },
    sandbox: { network: { allowedDomains: [new URL(url).hostname] } },
  })} ${args}`;

export const claudeFlags = ({ model, effort, permissionMode }: ClaudeOptions): string[] => [
  ...(model ? ["--model", model] : []),
  ...(effort ? ["--effort", effort] : []),
  ...(permissionMode ? ["--permission-mode", permissionMode] : []),
];

export const LOG_DIR = join(tmpdir(), "stelis-workshop");

export const agentFlags = (options: ClaudeOptions): string[] => [
  ...claudeFlags(options),
  "--add-dir",
  LOG_DIR,
];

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

export function failurePrompt(issue: Issue, name: string, step: string, output: string): string {
  return readPrompt(name, {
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

export interface AgentRun {
  flags: string[];
  tags: { issueNum: number; stepId: string; forStep?: string };
  prompt?: string;
  resume?: string;
  endOn?: "turn" | "plan";
}

export interface AgentEnd {
  outcome: "done" | "failed" | "stopped";
  message?: string;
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

async function ended(ctx: HandlerContext, issue: Issue, message?: string): Promise<AgentEnd> {
  await recordRebase(ctx, issue);
  return { outcome: "done", message };
}

const planSaved: StepEnd = (entry, { runId }) => UpsertPlan.is(entry) && entry.runId === runId;

const turnEnded: StepEnd = (entry, step) =>
  (TurnEnded.is(entry) && entry.payload.runId === step.runId) || planSaved(entry, step);

export async function runAgent(
  ctx: HandlerContext,
  issue: Issue,
  { flags, tags, prompt, resume, endOn = "turn" }: AgentRun,
): Promise<AgentEnd> {
  const args = prompt === undefined ? [] : [prompt];
  const previous = resume && issue.steps.find((step) => step.sessionId === resume)?.runId;
  if (previous) {
    await ctx.kill(previous);
  }
  const cwd = worktreeOf(issue);
  const start = await snapshot(cwd).catch(() => undefined);
  const run = await ctx.execute({
    cwd,
    tags: ({ runId }) => ({ ...tags, sessionId: resume ?? runId, prompt, snapshot: start }),
    command: ({ runId }) =>
      claude(
        workshop.url,
        runId,
        ...flags,
        ...(resume ? ["--resume", resume] : ["--session-id", runId]),
        ...args,
      ),
    endOn: endOn === "plan" ? planSaved : turnEnded,
    keepAlive: true,
  });
  if (run.status === "succeeded") {
    const { entry } = run;
    const message =
      entry && UpsertPlan.is(entry)
        ? entry.payload.plan
        : entry && TurnEnded.is(entry)
          ? entry.payload.message
          : undefined;
    return ended(ctx, issue, message);
  }
  if (run.exitCode === undefined) {
    return { outcome: "stopped" };
  }
  return run.exitCode === 0 ? ended(ctx, issue) : { outcome: "failed" };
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
  prompt: string;
}

export async function takeTurn(
  ctx: HandlerContext,
  { issue, session, forStep, prompt }: Turn,
): Promise<StepResult | undefined> {
  const { issueNum } = issue;
  const outcome = await ctx.sendCommand(
    session?.sessionId
      ? ResumeSession.create({
          issueNum,
          stepId: session.stepId,
          sessionId: session.sessionId,
          claude: session.claude,
          prompt,
          forStep,
        })
      : StartSession.create({ issueNum, prompt, forStep }),
  );
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? "The session did not start.");
  }
  const result = StepResult.safeParse(outcome.result);
  return result.success ? result.data : undefined;
}
