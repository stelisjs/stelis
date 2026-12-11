import { z } from "zod";
import type { Envelope } from "../../eventsourcing/definitions/event.js";

export const SessionModel = z.enum(["fable", "opus", "sonnet", "haiku"]);
export type SessionModel = z.infer<typeof SessionModel>;

export const SessionEffort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type SessionEffort = z.infer<typeof SessionEffort>;

export const SessionPermissionMode = z.enum([
  "manual",
  "acceptEdits",
  "auto",
  "plan",
  "dontAsk",
  "bypassPermissions",
]);
export type SessionPermissionMode = z.infer<typeof SessionPermissionMode>;

export const SessionOptions = z.object({
  model: SessionModel.optional(),
  effort: SessionEffort.optional(),
  permissionMode: SessionPermissionMode.optional(),
});
export type SessionOptions = z.infer<typeof SessionOptions>;

export const SessionEnd = z.object({
  outcome: z
    .enum(["done", "failed", "stopped"])
    .describe(
      "`stopped` when the run was killed or failed before its process exited.",
    ),
  sessionId: z.string(),
  runId: z.string(),
  message: z
    .string()
    .optional()
    .describe("Claude's last message at the turn end."),
  entry: z
    .custom<Envelope>()
    .optional()
    .describe("The entry named in `endOn` that ended the session's run."),
});
export type SessionEnd = z.infer<typeof SessionEnd>;

/** What a session run records under `tags.session` on its `stelis.RunStarted`. */
export const SessionTag = z.object({
  id: z.string(),
  prompt: z.string().optional(),
  ...SessionOptions.shape,
});
export type SessionTag = z.infer<typeof SessionTag>;

export function sessionTagOf(
  tags: Record<string, unknown>,
): SessionTag | undefined {
  const parsed = SessionTag.safeParse(tags["session"]);
  return parsed.success ? parsed.data : undefined;
}

/** The MCP servers of the `.mcp.json` in the folder a Claude session works in. */
export interface FolderMcp {
  /** What goes to `--mcp-config`: the file, or its servers as JSON when one of them is named `stelis`. */
  config: string;
  /** What goes to `--allowedTools` so the session may call the file's servers. */
  allowedTools: readonly string[];
}
