import type { IssueStatus, StepStatus } from "../../events/schema.ts";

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

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/i;

export const sentAt = (messageId: string) =>
  UUID_V7.test(messageId)
    ? new Date(
        parseInt(messageId.replace("-", "").slice(0, 12), 16),
      ).toISOString()
    : undefined;
