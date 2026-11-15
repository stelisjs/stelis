import type { z } from "zod";
import type { RunStatus } from "./run-board.js";

export class UnknownRun extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Unknown run "${runId}".`);
    this.name = "UnknownRun";
    this.runId = runId;
  }
}

export class UnregisteredRunType extends Error {
  readonly runType: string;

  constructor(runType: string) {
    super(`Run type "${runType}" is not registered.`);
    this.name = "UnregisteredRunType";
    this.runType = runType;
  }
}

export class RunAlreadyTerminal extends Error {
  readonly runId: string;
  readonly status: RunStatus;

  constructor(runId: string, status: RunStatus) {
    super(`Run "${runId}" is already ${status}.`);
    this.name = "RunAlreadyTerminal";
    this.runId = runId;
    this.status = status;
  }
}

export class CompletionValidationError extends Error {
  readonly runId: string;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(runId: string, issues: readonly z.core.$ZodIssue[]) {
    super(`Completion data for run "${runId}" is invalid.`);
    this.name = "CompletionValidationError";
    this.runId = runId;
    this.issues = issues;
  }
}

export class UnknownBot extends Error {
  readonly bot: string;

  constructor(bot: string) {
    super(`Unknown bot "${bot}".`);
    this.name = "UnknownBot";
    this.bot = bot;
  }
}

export class ChatNotReady extends Error {
  constructor() {
    super("Bot sessions are still starting; send the message again in a moment.");
    this.name = "ChatNotReady";
  }
}

export class UnknownChat extends Error {
  readonly chatId: string;

  constructor(chatId: string) {
    super(`Unknown chat "${chatId}".`);
    this.name = "UnknownChat";
    this.chatId = chatId;
  }
}

export class UnknownChannel extends Error {
  readonly channelId: string;

  constructor(channelId: string) {
    super(`Unknown channel "${channelId}".`);
    this.name = "UnknownChannel";
    this.channelId = channelId;
  }
}

export class ChatInChannel extends Error {
  readonly chatId: string;
  readonly channelId: string;

  constructor(chatId: string, channelId: string) {
    super(`Chat "${chatId}" belongs to channel "${channelId}"; send to the channel instead.`);
    this.name = "ChatInChannel";
    this.chatId = chatId;
    this.channelId = channelId;
  }
}

export class UnknownProcessManager extends Error {
  readonly processManagerId: string;

  constructor(processManagerId: string) {
    super(`Unknown process manager instance "${processManagerId}".`);
    this.name = "UnknownProcessManager";
    this.processManagerId = processManagerId;
  }
}

export class NotAChatSession extends Error {
  readonly chatId: string;
  readonly runId: string;

  constructor(chatId: string, runId: string) {
    super(`Run "${runId}" is not a session of chat "${chatId}".`);
    this.name = "NotAChatSession";
    this.chatId = chatId;
    this.runId = runId;
  }
}

export class UnknownTool extends Error {
  readonly bot: string;
  readonly tool: string;

  constructor(bot: string, tool: string) {
    super(`Bot "${bot}" has no tool "${tool}".`);
    this.name = "UnknownTool";
    this.bot = bot;
    this.tool = tool;
  }
}

export class ToolInputError extends Error {
  readonly tool: string;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(tool: string, issues: readonly z.core.$ZodIssue[]) {
    super(`Input for tool "${tool}" is invalid.`);
    this.name = "ToolInputError";
    this.tool = tool;
    this.issues = issues;
  }
}

export class UnknownAttachment extends Error {
  constructor(message = "Unknown attachment.") {
    super(message);
    this.name = "UnknownAttachment";
  }
}

export class UploadRefused extends Error {
  readonly tooLarge: boolean;

  constructor(message: string, options: { tooLarge?: boolean } = {}) {
    super(message);
    this.name = "UploadRefused";
    this.tooLarge = options.tooLarge ?? false;
  }
}

export class InvalidTriggers extends Error {
  readonly issues?: readonly z.core.$ZodIssue[];

  constructor(message: string, issues?: readonly z.core.$ZodIssue[]) {
    super(message);
    this.name = "InvalidTriggers";
    this.issues = issues;
  }
}

export class TriggersConflict extends Error {
  constructor() {
    super("The triggers changed since they were loaded. Reload and try again.");
    this.name = "TriggersConflict";
  }
}

export class UnknownPlugin extends Error {
  readonly plugin: string;

  constructor(plugin: string) {
    super(`Unknown plugin "${plugin}".`);
    this.name = "UnknownPlugin";
    this.plugin = plugin;
  }
}

export type PluginSettingsRefusal =
  | "no_plugin_settings"
  | "invalid_plugin_settings"
  | "secret_ref_refused";

export class PluginSettingsRefused extends Error {
  readonly code: PluginSettingsRefusal;
  readonly details?: unknown;

  constructor(code: PluginSettingsRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "PluginSettingsRefused";
    this.code = code;
    this.details = details;
  }
}

export class UnknownFieldOptions extends Error {
  constructor() {
    super("This field has no lookup provider.");
    this.name = "UnknownFieldOptions";
  }
}

/** Thrown by a plugin that needs a setting the user has not saved yet. */
export class PluginNotConfigured extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginNotConfigured";
  }
}

export type AppendRefusal =
  | "reserved_command_type"
  | "unknown_command_type"
  | "secret_ref_refused"
  | "invalid_payload"
  | "reserved_origin";

export class AppendRefused extends Error {
  readonly code: AppendRefusal;
  readonly details?: unknown;

  constructor(code: AppendRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "AppendRefused";
    this.code = code;
    this.details = details;
  }
}

export type QueryRefusal = "unknown_query_type" | "invalid_payload";

export class QueryRefused extends Error {
  readonly code: QueryRefusal;
  readonly details?: unknown;

  constructor(code: QueryRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "QueryRefused";
    this.code = code;
    this.details = details;
  }
}

export class QueryRejected extends Error {
  readonly query: string;

  constructor(query: string, why: string) {
    super(why);
    this.name = "QueryRejected";
    this.query = query;
  }
}
