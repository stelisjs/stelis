import type { z } from "zod";

export class UnknownBot extends Error {
  readonly bot: string;

  constructor(bot: string) {
    super(`Unknown bot "${bot}".`);
    this.name = "UnknownBot";
    this.bot = bot;
  }
}

export class ChannelNotReady extends Error {
  constructor() {
    super(
      "Bot sessions are still starting; send the message again in a moment.",
    );
    this.name = "ChannelNotReady";
  }
}

export class BotsHostedElsewhere extends Error {
  constructor() {
    super(
      "This process hosts no bots; they run in the process that runs the group listing the channel handlers.",
    );
    this.name = "BotsHostedElsewhere";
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

export class NotABotSession extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Run "${runId}" is not a bot session.`);
    this.name = "NotABotSession";
    this.runId = runId;
  }
}

export class NotSubscribed extends Error {
  readonly bot: string;
  readonly channelId: string;

  constructor(bot: string, channelId: string) {
    super(`Bot "${bot}" is not subscribed to channel "${channelId}".`);
    this.name = "NotSubscribed";
    this.bot = bot;
    this.channelId = channelId;
  }
}

export class ChannelNotPublic extends Error {
  readonly channelId: string;

  constructor(channelId: string) {
    super(`Channel "${channelId}" is private: only its own bots are in it.`);
    this.name = "ChannelNotPublic";
    this.channelId = channelId;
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

export class ChannelMessageRefused extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ChannelMessageRefused";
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

export type BotRefusal =
  | "unknown_bot"
  | "unknown_bot_template"
  | "unknown_bot_plugin"
  | "invalid_bot_config"
  | "invalid_bot_folder"
  | "bot_update_conflict"
  | "bot_preview_failed";

export class BotError extends Error {
  readonly code: BotRefusal;
  readonly details?: unknown;
  constructor(code: BotRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "BotError";
    this.code = code;
    this.details = details;
  }
}

export class UnknownMessage extends Error {
  constructor(
    messageId: string,
    message = `Message "${messageId}" does not exist in this channel.`,
  ) {
    super(message);
    this.name = "UnknownMessage";
  }
}

export class ThreadRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThreadRefused";
  }
}

export class BotTriggerRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BotTriggerRefused";
  }
}
