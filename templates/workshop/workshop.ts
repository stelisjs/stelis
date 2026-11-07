import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import { EndTurn } from "./commands/commands.ts";
import type { ClaudeOptions } from "./events/schema.ts";
import { checkedOutBranch, repositoryRoot } from "./git/git.ts";

export interface WorkshopSettings {
  target: string;
  url: string;
  mainBranch?: string;
  worktreeRoot?: string;
  preview?: string;
  previewDatabase: string;
}

export interface Workshop {
  root: string;
  target: string;
  url: string;
  mainBranch: string;
  worktreeRoot: string;
  preview: string;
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

export const commitPrompt = (issue: string, mainBranch: string) =>
  [
    `The work in this worktree is staged. It is a branch off ${mainBranch} that implements the issue below.`,
    "Review the staged changes and commit them as one commit with a conventional commit message. Leave the worktree clean.",
    "If `git commit` fails, a hook rejecting the changes for instance, do not fix anything and do not retry: end your turn with what `git commit` printed, word for word.",
    "",
    "Issue:",
    issue,
  ].join("\n");

const REJECTION_LIMIT = 20_000;

export const rejectedCommitPrompt = (output: string) =>
  [
    "Committing the work in this worktree failed with the output below. Fix what it reports, but do not commit: the commit runs again when your turn ends.",
    "",
    "```",
    output.length > REJECTION_LIMIT ? `…${output.slice(-REJECTION_LIMIT)}` : output,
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
    previewDatabase: settings.previewDatabase,
  };
}

export function titleOf(prompt: string): string {
  const line =
    prompt
      .trim()
      .split("\n")[0]
      ?.replace(/^#+\s*/, "")
      .trim() ?? "";
  return line.length > 72 ? `${line.slice(0, 71).trimEnd()}…` : line;
}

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
