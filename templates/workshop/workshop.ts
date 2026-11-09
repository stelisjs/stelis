import { tmpdir } from "node:os";
import { join } from "node:path";
import { sh } from "stelisjs";
import { EndTurn } from "./commands/commands.ts";
import type { CheckedStage, ClaudeOptions } from "./events/schema.ts";

export interface Workshop {
  root: string;
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  port: number;
  uiPort: number;
  url: string;
  db: string;
  previewDatabase: string;
  preview: string;
  setup?: string;
  format?: string;
  lint?: string;
  test?: string;
}

export const claude = (url: string, runId: string, ...args: string[]) =>
  sh`claude --settings ${JSON.stringify({
    hooks: {
      Stop: [
        { hooks: [{ type: "http", url: `${url}/api/runs/${runId}/commands/${EndTurn.name}` }] },
      ],
    },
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

export const AGENT_RULES =
  "Do not run the linter or the tests and do not commit: the workshop runs them as separate stages and sends you back what fails.";

export const implementPrompt = (issue: string) => `${issue}\n\n${AGENT_RULES}`;

export const commitPrompt = (issue: string, mainBranch: string) =>
  [
    `The work in this worktree is staged. It is a branch off ${mainBranch} that implements the issue below.`,
    "Review the staged changes and commit them as one commit with a conventional commit message. Leave the worktree clean.",
    "If `git commit` fails, a hook rejecting the changes for instance, do not fix anything and do not retry: end your turn with what `git commit` printed, word for word.",
    "",
    "Issue:",
    issue,
  ].join("\n");

const OUTPUT_LIMIT = 20_000;

const excerpt = (output: string) =>
  output.length > OUTPUT_LIMIT ? `…${output.slice(-OUTPUT_LIMIT)}` : output;

const FAILURES: Record<CheckedStage, string> = {
  format: "Formatting the work in this worktree failed with the output below.",
  lint: "Linting the work in this worktree failed with the output below.",
  test: "The tests of the work in this worktree failed with the output below.",
  commit: "Committing the work in this worktree failed with the output below.",
};

export const failurePrompt = (stage: CheckedStage, output: string, log: string) =>
  [
    `${FAILURES[stage]} Fix what it reports. ${AGENT_RULES}`,
    "",
    `The full output is in ${log}; the output below is only its end, so search the full output for every error.`,
    "",
    "```",
    excerpt(output),
    "```",
  ].join("\n");

export const resolvePrompt = (issue: string, onto: string) =>
  [
    `A rebase of this worktree's branch onto ${onto} stopped on conflicts. The branch implements the issue below.`,
    `Resolve the conflicts so that both the issue and the changes on ${onto} keep working, stage the files and run \`git -c core.editor=true rebase --continue\`. Repeat for every commit that conflicts until the rebase finishes. Do not abort the rebase.`,
    "Do not run the linter or the tests: the workshop runs them as separate stages.",
    "",
    "Issue:",
    issue,
  ].join("\n");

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
