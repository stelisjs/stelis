import { basename, dirname, join, resolve } from "node:path";
import { shellQuote } from "stelisjs";
import { checkedOutBranch, repositoryRoot } from "./git/git.ts";

export interface WorkshopSettings {
  target: string;
  mainBranch?: string;
  worktreeRoot?: string;
  implement?: (prompt: string, sessionId: string) => string;
  resume?: (sessionId: string) => string;
  commit?: (prompt: string, sessionId: string) => string;
}

export interface Workshop {
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  implement: (prompt: string, sessionId: string) => string;
  resume: (sessionId: string) => string;
  commit: (prompt: string, sessionId: string) => string;
}

export const commitPrompt = (task: string, mainBranch: string) =>
  [
    `Commit the work in this worktree. It is a branch off ${mainBranch} that implements the task below.`,
    "Review the changes, stage everything that belongs to the task, and commit with a conventional commit message. Leave the worktree clean, then exit.",
    "",
    "Task:",
    task,
  ].join("\n");

export function defineWorkshop(settings: WorkshopSettings): Workshop {
  if (!settings.target) throw new Error("Name the target repository in WORKSHOP_TARGET.");
  const target = repositoryRoot(resolve(settings.target));
  const mainBranch = settings.mainBranch ?? checkedOutBranch(target);
  return {
    target,
    mainBranch,
    worktreeRoot: settings.worktreeRoot ?? join(dirname(target), `${basename(target)}.worktrees`),
    implement:
      settings.implement ??
      ((prompt, sessionId) => `claude --session-id ${sessionId} ${shellQuote(prompt)}`),
    resume: settings.resume ?? ((sessionId) => `claude --resume ${sessionId}`),
    commit:
      settings.commit ??
      ((prompt, sessionId) =>
        `claude --session-id ${sessionId} ${shellQuote(commitPrompt(prompt, mainBranch))}`),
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
