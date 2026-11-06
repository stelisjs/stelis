import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import { EndTurn } from "./commands/commands.ts";
import { checkedOutBranch, repositoryRoot } from "./git/git.ts";

export interface WorkshopSettings {
  target: string;
  url: string;
  mainBranch?: string;
  worktreeRoot?: string;
  implement?: (prompt: string, sessionId: string) => string;
  resume?: (sessionId: string) => string;
  preview?: string;
  previewDatabase: string;
  commit?: (prompt: string, sessionId: string) => string;
}

export interface Workshop {
  root: string;
  target: string;
  url: string;
  mainBranch: string;
  worktreeRoot: string;
  implement: (prompt: string, sessionId: string) => string;
  resume: (sessionId: string) => string;
  preview: string;
  previewDatabase: string;
  commit: (prompt: string, sessionId: string) => string;
}

export const claude = (url: string, ...args: string[]) =>
  sh`claude --settings ${JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "http", url: `${url}/api/commands/${EndTurn.name}` }] }] },
  })} ${args}`;

export const commitPrompt = (task: string, mainBranch: string) =>
  [
    `Commit the work in this worktree. It is a branch off ${mainBranch} that implements the task below.`,
    "Review the changes, stage everything that belongs to the task, and commit with a conventional commit message. Leave the worktree clean.",
    "",
    "Task:",
    task,
  ].join("\n");

export function defineWorkshop(settings: WorkshopSettings): Workshop {
  if (!settings.target) throw new Error("Name the target repository in WORKSHOP_TARGET.");
  const target = repositoryRoot(resolve(settings.target));
  const mainBranch = settings.mainBranch ?? checkedOutBranch(target);
  const { url } = settings;
  return {
    root: dirname(fileURLToPath(import.meta.url)),
    target,
    url,
    mainBranch,
    worktreeRoot: settings.worktreeRoot ?? join(dirname(target), `${basename(target)}.worktrees`),
    implement:
      settings.implement ?? ((prompt, sessionId) => claude(url, "--session-id", sessionId, prompt)),
    resume: settings.resume ?? ((sessionId) => claude(url, "--resume", sessionId)),
    preview: settings.preview || "pnpm install && pnpm start",
    previewDatabase: settings.previewDatabase,
    commit:
      settings.commit ??
      ((prompt, sessionId) =>
        claude(url, "--session-id", sessionId, commitPrompt(prompt, mainBranch))),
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

export function slugOf(taskId: string, title: string): string {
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
  return [taskId.slice(0, 6), words].filter(Boolean).join("-");
}
