import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import { EndTurn } from "./commands/commands.ts";
import type { ClaudeOptions, StageName } from "./events/schema.ts";
import { checkedOutBranch, repositoryRoot } from "./git/git.ts";

export interface WorkshopSettings {
  target: string;
  url: string;
  mainBranch?: string;
  worktreeRoot?: string;
  preview?: string;
  lint?: string;
  test?: string;
  previewDatabase: string;
}

export interface Workshop {
  root: string;
  target: string;
  url: string;
  mainBranch: string;
  worktreeRoot: string;
  preview: string;
  lint?: string;
  test?: string;
  previewDatabase: string;
}

export const claude = (url: string, ...args: string[]) =>
  sh`claude --settings ${JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "http", url: `${url}/api/commands/${EndTurn.name}` }] }] },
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
  "Do not run the linter or the tests and do not commit: the workshop runs lint, test and commit once your turn ends, and sends you back what fails.";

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

export const excerpt = (output: string) =>
  output.length > OUTPUT_LIMIT ? `…${output.slice(-OUTPUT_LIMIT)}` : output;

const FAILURES: Record<Exclude<StageName, "agent">, string> = {
  lint: "Linting the work in this worktree failed with the output below.",
  test: "The tests of the work in this worktree failed with the output below.",
  commit: "Committing the work in this worktree failed with the output below.",
};

export const failurePrompt = (stage: Exclude<StageName, "agent">, output: string, log?: string) =>
  [
    `${FAILURES[stage]} Fix what it reports. ${AGENT_RULES}`,
    ...(log
      ? [
          "",
          `The full output is in ${log}; the output below is only its end, so search the full output for every error.`,
        ]
      : []),
    "",
    "```",
    excerpt(output),
    "```",
  ].join("\n");

export const resolvePrompt = (issue: string, onto: string) =>
  [
    `A rebase of this worktree's branch onto ${onto} stopped on conflicts. The branch implements the issue below.`,
    `Resolve the conflicts so that both the issue and the changes on ${onto} keep working, stage the files and run \`git -c core.editor=true rebase --continue\`. Repeat for every commit that conflicts until the rebase finishes. Do not abort the rebase.`,
    "",
    "Issue:",
    issue,
  ].join("\n");

export function defineWorkshop(settings: WorkshopSettings): Workshop {
  if (!settings.target) throw new Error("Name the target repository in WORKSHOP_TARGET.");
  const target = repositoryRoot(resolve(settings.target));
  return {
    root: dirname(fileURLToPath(import.meta.url)),
    target,
    url: settings.url,
    mainBranch: settings.mainBranch ?? checkedOutBranch(target),
    worktreeRoot: settings.worktreeRoot ?? join(dirname(target), `${basename(target)}.worktrees`),
    preview: settings.preview || "pnpm install && pnpm start",
    lint: settings.lint || undefined,
    test: settings.test || undefined,
    previewDatabase: settings.previewDatabase,
  };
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
