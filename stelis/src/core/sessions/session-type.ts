import { z } from "zod";
import type { BotTool } from "../bots/bot.js";
import type { Envelope } from "../events/event.js";
import type { EntryDef } from "../events/command.js";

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

export const SessionTypeSettings = z.strictObject({
  prompt: z.string().meta({
    title: "Prompt",
    format: "multiline",
    description:
      "Sessions of this type start with it. A {{name}} placeholder is filled by the caller.",
  }),
  model: SessionModel.optional().meta({ title: "Model" }),
  effort: SessionEffort.optional().meta({ title: "Effort" }),
  permissionMode: SessionPermissionMode.optional().meta({ title: "Permission mode" }),
});
export type SessionTypeSettings = z.infer<typeof SessionTypeSettings>;

export interface SessionTypeSpec extends SessionOptions {
  id: string;
  name: string;
  /** The prompt a session starts with; empty starts Claude with no prompt. */
  prompt: string;
  /** Commands and queries the session may call over MCP; each must be listed in `mcp.tools`. */
  tools?: readonly BotTool[];
  /** Extra arguments for `claude`, such as `["--add-dir", dir]`. */
  flags?: readonly string[];
}

export interface SessionTypeDef {
  readonly kind: "sessionType";
  readonly id: string;
  readonly name: string;
  readonly defaults: SessionTypeSettings;
  readonly tools: readonly BotTool[];
  readonly flags: readonly string[];
}

/** A named kind of Claude Code session that handlers start with `ctx.runSession`. */
export function defineSessionType(spec: SessionTypeSpec): SessionTypeDef {
  if (!/^[\w-]+$/.test(spec.id ?? "")) {
    throw new TypeError(
      `Session type id "${spec.id}" must use letters, digits, underscores or hyphens.`,
    );
  }
  if (typeof spec.name !== "string" || spec.name.trim() === "") {
    throw new TypeError(`Session type "${spec.id}" needs a name.`);
  }
  const { id, name, tools = [], flags = [], ...settings } = spec;
  return {
    kind: "sessionType",
    id,
    name,
    defaults: SessionTypeSettings.parse(settings),
    tools,
    flags,
  };
}

export function isSessionTypeDef(value: unknown): value is SessionTypeDef {
  return (value as SessionTypeDef | undefined)?.kind === "sessionType";
}

export interface RunSessionOptions extends SessionOptions {
  title: string;
  cwd?: string;
  /** Values for the `{{name}}` placeholders in the type's prompt. */
  values?: Record<string, string>;
  /** Sent in place of the type's prompt. */
  prompt?: string;
  /** The Claude session id to resume; its previous run is killed first. */
  resume?: string;
  /** Recorded on the run beside the session. */
  tags?: Record<string, unknown>;
  /** `turn` ends at Claude's next turn end; an entry ends when this run appends it. */
  endOn?: "turn" | EntryDef;
}

export interface SessionEnd {
  /** `stopped` when the run was killed or failed before its process exited. */
  outcome: "done" | "failed" | "stopped";
  sessionId: string;
  runId: string;
  /** Claude's last message at the turn end. */
  message?: string;
  /** The entry named in `endOn` that ended the session's run. */
  entry?: Envelope;
}

export type RunSession = (type: SessionTypeDef, options: RunSessionOptions) => Promise<SessionEnd>;

/** What a session run records under `tags.session` on its `stelis.RunStarted`. */
export const SessionTag = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  prompt: z.string().optional(),
  ...SessionOptions.shape,
});
export type SessionTag = z.infer<typeof SessionTag>;

export function sessionTagOf(tags: Record<string, unknown>): SessionTag | undefined {
  const parsed = SessionTag.safeParse(tags["session"]);
  return parsed.success ? parsed.data : undefined;
}

export function fillPrompt(text: string, values: Record<string, string>, source: string): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(`${source} uses {{${key}}}, which is not set here.`);
    }
    return value;
  });
}
