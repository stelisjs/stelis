import type { IssueStatus, StepStatus } from "../../events/schema.ts";

export const BOT = "project-manager";

export type Shade = StepStatus | "pending";

export const DOT: Record<Shade, string> = {
  pending: "border border-border bg-card",
  running: "bg-progress animate-blink motion-reduce:animate-none",
  done: "bg-done",
  failed: "bg-destructive",
};

export const STATUS_DOT: Record<Exclude<IssueStatus, "merged">, string> = {
  new: "bg-muted-foreground/50",
  running: DOT.running,
  "waiting-approval": "bg-attention",
  failed: DOT.failed,
  stopped: "border border-attention",
};

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString();

export const firstLine = (text: string | undefined) =>
  text?.trim().split("\n")[0] ?? "";

const TAG_COLORS = [
  "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
  "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-lime-100 text-lime-800 dark:bg-lime-950 dark:text-lime-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-200",
  "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-950 dark:text-fuchsia-200",
  "bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200",
];

export function tagColor(tag: string): string {
  let hash = 0;
  for (const char of tag) {
    hash = (hash * 31 + char.codePointAt(0)!) | 0;
  }
  return TAG_COLORS[Math.abs(hash) % TAG_COLORS.length]!;
}
