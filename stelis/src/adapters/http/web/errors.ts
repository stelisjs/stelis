import { reason } from "../../../shared/reason.js";
import {
  DynamicBotError,
  type DynamicBotRefusal,
} from "../../../core/bots/errors/bot-errors.js";
import {
  SessionTypeError,
  type SessionTypeRefusal,
} from "../../../core/sessions/errors/session-errors.js";
import {
  AppendRefused,
  AppendsPaused,
  ImportRefused,
  QueryRefused,
  QueryRejected,
} from "../../../core/eventsourcing/errors/event-errors.js";
import {
  BotsHostedElsewhere,
  ChannelMessageRefused,
  ChannelNotReady,
  NotABotSession,
  NotSubscribed,
  ToolInputError,
  UnknownAttachment,
  UnknownBot,
  UnknownChannel,
  UnknownMessage,
  UnknownTool,
  UploadRefused,
} from "../../../core/bots/errors/bot-errors.js";
import {
  CommandNotRunning,
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnknownProcessManager,
} from "../../../core/runs/errors/run-errors.js";
import {
  PluginNotConfigured,
  PluginSettingsRefused,
  UnknownFieldOptions,
  UnknownPlugin,
} from "../../../core/plugins/errors/plugin-errors.js";

export const MAX_BODY_SIZE = "1mb";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type ErrorClass = abstract new (...args: never[]) => Error;

const DOMAIN_ERRORS: readonly (readonly [ErrorClass, number, string])[] = [
  [UnknownRun, 404, "unknown_run"],
  [UnknownBot, 404, "unknown_bot"],
  [UnknownChannel, 404, "unknown_channel"],
  [UnknownMessage, 404, "unknown_message"],
  [ChannelNotReady, 503, "channel_not_ready"],
  [NotSubscribed, 403, "not_subscribed"],
  [BotsHostedElsewhere, 409, "bots_elsewhere"],
  [AppendsPaused, 503, "appends_paused"],
  [ImportRefused, 409, "import_refused"],
  [ChannelMessageRefused, 409, "message_refused"],
  [UnknownProcessManager, 404, "unknown_process_manager"],
  [UnknownTool, 404, "unknown_tool"],
  [NotABotSession, 409, "not_a_session"],
  [ToolInputError, 400, "invalid_tool_input"],
  [RunAlreadyTerminal, 409, "run_already_terminal"],
  [CommandNotRunning, 409, "command_not_running"],
  [CompletionValidationError, 400, "invalid_completion_data"],
  [UnknownAttachment, 404, "unknown_attachment"],
  [UnknownPlugin, 404, "unknown_plugin"],
  [UnknownFieldOptions, 404, "unknown_field_options"],
  [PluginNotConfigured, 400, "plugin_not_configured"],
  [QueryRejected, 422, "query_rejected"],
];

const DYNAMIC_BOT_STATUS: Record<DynamicBotRefusal, number> = {
  unknown_dynamic_bot: 404,
  unknown_bot_template: 404,
  no_bot_settings: 404,
  invalid_bot_config: 400,
  bot_update_conflict: 409,
  bot_preview_failed: 400,
};

const SESSION_TYPE_STATUS: Record<SessionTypeRefusal, number> = {
  unknown_session_type: 404,
  invalid_session_type_settings: 400,
  session_type_update_conflict: 409,
};

export function asHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) {
    return err;
  }
  if (err instanceof DynamicBotError) {
    return new HttpError(
      DYNAMIC_BOT_STATUS[err.code],
      err.code,
      err.message,
      err.details,
    );
  }
  if (err instanceof SessionTypeError) {
    return new HttpError(
      SESSION_TYPE_STATUS[err.code],
      err.code,
      err.message,
      err.details,
    );
  }
  if (
    err instanceof AppendRefused ||
    err instanceof QueryRefused ||
    err instanceof PluginSettingsRefused
  ) {
    return new HttpError(400, err.code, err.message, err.details);
  }
  if (err instanceof UploadRefused) {
    return new HttpError(
      err.tooLarge ? 413 : 400,
      "invalid_upload",
      err.message,
    );
  }
  for (const [type, status, code] of DOMAIN_ERRORS) {
    if (err instanceof type) {
      return new HttpError(
        status,
        code,
        err.message,
        (err as { issues?: unknown }).issues,
      );
    }
  }
  const type = (err as { type?: string }).type;
  if (type === "entity.too.large") {
    return new HttpError(
      413,
      "body_too_large",
      `Request body exceeds ${MAX_BODY_SIZE}.`,
    );
  }
  if (type === "entity.parse.failed") {
    return new HttpError(
      400,
      "invalid_json",
      `Request body is not valid JSON: ${reason(err)}`,
    );
  }
  return new HttpError(500, "internal", "The request failed.");
}

export function errorResponse(err: HttpError): Response {
  return Response.json(
    { error: { code: err.code, message: err.message, details: err.details } },
    { status: err.status },
  );
}
