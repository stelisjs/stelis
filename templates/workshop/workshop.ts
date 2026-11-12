import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sh, type HandlerContext } from "stelisjs";
import { EndTurn, ResumeSession, StartSession } from "./commands/commands.ts";
import { IssueRebased } from "./events/events.ts";
import {
  isSession,
  openClaude,
  sessionName,
  type Issue,
  type IssueStep,
} from "./events/projection.ts";
import {
  StepResult,
  type CheckedStep,
  type ClaudeOptions,
  type Workflow,
} from "./events/schema.ts";
import { mergeBase } from "./git/git.ts";
import { workshop } from "./project.config.ts";
import { readPrompt } from "./prompts.ts";

export interface Workshop {
  root: string;
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  port: number;
  uiPort: number;
  url: string;
  db: string;
  workflows: Workflow[];
}

export const claude = (url: string, runId: string, ...args: string[]) =>
  sh`claude --settings ${JSON.stringify({
    hooks: {
      Stop: [
        { hooks: [{ type: "http", url: `${url}/api/runs/${runId}/commands/${EndTurn.name}` }] },
      ],
    },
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
  step: CheckedStep;
  output: string;
}

export function sessionPrompt(
  issueNum: number,
  { prompt, failure }: { prompt?: string; failure?: Failure },
): string | undefined {
  if (prompt !== undefined || !failure) return prompt;
  const log = join(LOG_DIR, `${issueNum}-${failure.step}.log`);
  mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(log, failure.output);
  return readPrompt("failurePrompt", { step: failure.step, log, output: excerpt(failure.output) });
}

export const issueText = ({ title, prompt }: { title: string; prompt: string }) =>
  !title ? prompt : prompt.trim() ? `# ${title}\n\n${prompt}` : title;

export function slugOf(issueNum: number, title: string): string {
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
  return [issueNum, words].filter(Boolean).join("-");
}

export function worktreeOf(issue: Issue): string {
  if (!issue.worktree) throw new Error("The issue has no worktree yet.");
  if (!existsSync(issue.worktree)) throw new Error(`The worktree ${issue.worktree} is gone.`);
  return issue.worktree;
}

export function checkIfIssueIsReady(issue: Issue): void {
  if (issue.status === "new") throw new Error("The issue is not started yet.");
  if (issue.status === "merged") throw new Error("The issue is merged.");
}

export function checkIfWorktreeIsReady(issue: Issue): void {
  worktreeOf(issue);
}

export interface AgentRun {
  flags: string[];
  tags: { issueNum: number; stepId: string; forStep?: string };
  prompt?: string;
  resume?: string;
}

export interface AgentEnd {
  outcome: "done" | "failed" | "stopped";
  message?: string;
}

async function ended(ctx: HandlerContext, issue: Issue, message?: string): Promise<AgentEnd> {
  const { issueNum, worktree } = issue;
  if (worktree && existsSync(worktree)) {
    const base = await mergeBase(worktree, workshop.mainBranch);
    if (base !== issue.base) await ctx.emit(IssueRebased.create({ issueNum, base }));
  }
  return { outcome: "done", message };
}

export async function runAgent(
  ctx: HandlerContext,
  issue: Issue,
  { flags, tags, prompt, resume }: AgentRun,
): Promise<AgentEnd> {
  const args = prompt === undefined ? [] : [prompt];
  const run = await ctx.execute({
    cwd: worktreeOf(issue),
    tags: ({ runId }) => ({ ...tags, sessionId: resume ?? runId, prompt }),
    command: ({ runId }) =>
      claude(
        workshop.url,
        runId,
        ...flags,
        ...(resume ? ["--resume", resume] : ["--session-id", runId]),
        ...args,
      ),
    endOn: EndTurn,
  });
  if (run.status === "succeeded")
    return ended(ctx, issue, run.entry?.payload.last_assistant_message);
  if (run.exitCode === undefined) return { outcome: "stopped" };
  return run.exitCode === 0 ? ended(ctx, issue) : { outcome: "failed" };
}

export function sessionOf(issue: Issue, stepId: string | undefined): IssueStep | undefined {
  if (stepId === undefined) return undefined;
  const session = issue.steps.find((step) => step.stepId === stepId);
  if (!session || !isSession(session.step)) throw new Error("There is no such session.");
  if (!session.sessionId) throw new Error(`${sessionName(issue, session)} has not started Claude.`);
  if (openClaude(session))
    throw new Error(`Claude is still working in ${sessionName(issue, session)}.`);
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
  if (outcome.status !== "done") throw new Error(outcome.reason ?? "The session did not start.");
  const result = StepResult.safeParse(outcome.result);
  return result.success ? result.data : undefined;
}
