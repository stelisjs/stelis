import type { z } from "zod";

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
    super(
      "Bot sessions are still starting; send the message again in a moment.",
    );
    this.name = "ChatNotReady";
  }
}

export class BotsHostedElsewhere extends Error {
  constructor() {
    super(
      "This process hosts no bots; they run in the process that runs the group listing the chat handlers.",
    );
    this.name = "BotsHostedElsewhere";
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

export class ChatMessageRefused extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ChatMessageRefused";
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

export type DynamicBotRefusal =
  | "unknown_dynamic_bot"
  | "unknown_bot_template"
  | "no_bot_settings"
  | "invalid_bot_config"
  | "bot_update_conflict"
  | "bot_preview_failed";

export class DynamicBotError extends Error {
  readonly code: DynamicBotRefusal;
  readonly details?: unknown;
  constructor(code: DynamicBotRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "DynamicBotError";
    this.code = code;
    this.details = details;
  }
}

export class UnknownChatMessage extends Error {
  constructor(
    messageId: string,
    message = `Message "${messageId}" does not exist in this chat.`,
  ) {
    super(message);
    this.name = "UnknownChatMessage";
  }
}
