import {
  McpServer,
  type CallToolResult,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import {
  CommandNotRunning,
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnknownProcessManager,
} from "../../core/runs/errors/run-errors.js";
import {
  ChannelNotPublic,
  NotABotSession,
  NotSubscribed,
  ToolInputError,
  UnknownBot,
  UnknownChannel,
  UnknownTool,
} from "../../core/bots/errors/bot-errors.js";
import {
  QueryRefused,
  QueryRejected,
} from "../../core/eventsourcing/errors/event-errors.js";
import {
  toolDef,
  toolName,
  type ThreadToolName,
} from "../../core/bots/definitions/bot.js";
import type { ChatService } from "../../core/bots/services/chat-service.js";
import type { EventLog } from "../../core/eventsourcing/services/event-log.js";
import {
  sendTool,
  type CommandRouter,
} from "../../core/eventsourcing/services/send-command.js";
import { isQueryDef } from "../../core/eventsourcing/definitions/command.js";
import type { Queries } from "../../core/eventsourcing/services/queries.js";
import type {
  McpTool,
  StelisMcpConfig,
} from "../../core/config/services/mcp-tools.js";
import { inspectInputSchema } from "../../core/runs/services/schema-inspection.js";
import { UnknownMessage } from "../../core/bots/errors/bot-errors.js";
import type { RunService } from "../../core/runs/services/run-service.js";
import {
  completionInput,
  completionOutput,
  getMessageInput,
  getMessageOutput,
  getMessagesInput,
  getMessagesOutput,
  getRunInput,
  getRunOutput,
  joinChannelInput,
  joinChannelOutput,
  leaveChannelInput,
  leaveChannelOutput,
  listChannelsInput,
  listChannelsOutput,
  runToolInput,
  runToolOutput,
  sendMessageInput,
  sendMessageOutput,
  sessionIds,
} from "./schemas.js";
import { reason } from "../../shared/reason.js";
import { z } from "zod";
import {
  AnswerStage,
  FinishStage,
  ForwardMessages,
  OpenThread,
  RemoveBotTrigger,
  SetBotTrigger,
  SetSubscription,
  SetThreadStatus,
  SkipStage,
  WriteBotProfile,
} from "../../core/system/commands/stelis-commands.js";
import {
  TRIGGER_FIRES_PER_HOUR,
  type TriggerToolName,
} from "../../core/bots/definitions/bot-trigger.js";
import { PROFILE_TOOL } from "../../core/bots/definitions/bot-template.js";

export const STELIS_MCP_PROTOCOL_VERSION = "2026-07-28";
export const STELIS_MCP_TOOL_NAMES = [
  "stelis_get_run",
  "stelis_success",
  "stelis_fail",
  "sendMessage",
  "getMessage",
  "getMessages",
  "listChannels",
  "joinChannel",
  "leaveChannel",
  "stelis_run_tool",
  "finishStage",
  "answerStage",
  "skipStage",
] as const;

export interface StelisMcpToolsOptions {
  runService: RunService;
  version: string;
  mcp?: StelisMcpConfig;
  session?: { runId?: string };
  log?: EventLog;
  router?: CommandRouter;
  queries?: Queries;
  chats?: ChatService;
  warn?: (message: string) => void;
}

export function createStelisMcpServer(
  options: StelisMcpToolsOptions,
): McpServer {
  const warn = options.warn ?? (() => {});
  const ids = sessionIds(options.session);
  const server = new McpServer(
    { name: "stelis", version: options.version },
    {
      supportedProtocolVersions: [STELIS_MCP_PROTOCOL_VERSION],
      instructions:
        "For built-in tools that take runId, use the Run ID supplied by the host or a preceding tool call. In a bot session the connection supplies runId; omit it. Project tools take only their command input. In a bot session, reply with sendMessage, read messages with getMessage and getMessages, find and join public channels with listChannels, joinChannel and leaveChannel, open and manage threads with openThread, forwardMessages, setThreadStatus and setSubscription, and call project tools directly by their registered names. Query tools return their answer and save nothing; command tools return their outcome, or pending when the command is still running after two seconds.",
    },
  );

  server.registerTool(
    "stelis_get_run",
    {
      description:
        "Inspect one Stelis Run before acting. Returns its tags, current state, and the schemas its success and failure data must match.",
      inputSchema: getRunInput,
      outputSchema: getRunOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId }) =>
      runTool(warn, () => result(options.runService.inspect(runId))),
  );

  server.registerTool(
    "stelis_success",
    {
      description:
        "Record a successful Outcome for a Stelis Run after the work is complete. Inspect the Run first and supply a data object that matches its success schema. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, data }) =>
      runTool(warn, async () =>
        result(await options.runService.complete(runId, "success", data)),
      ),
  );

  server.registerTool(
    "stelis_fail",
    {
      description:
        "Record a failed Stelis Outcome when the Run cannot be completed. A successful tool call means the failed Outcome was stored. Inspect the Run first. Do not retry after a lost response; inspect the Run to recover.",
      inputSchema: completionInput,
      outputSchema: completionOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, data }) =>
      runTool(warn, async () =>
        result(await options.runService.complete(runId, "fail", data)),
      ),
  );

  server.registerTool(
    "sendMessage",
    {
      description:
        "Send one whole message as this bot session to a channel you are subscribed to, or to a public channel, which you join first, notified only when mentioned. Returns accepted once the message is saved; it reaches the channel shortly after.",
      inputSchema: sendMessageInput(ids),
      outputSchema: sendMessageOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, channelId, message, done }) =>
      runTool(warn, async () => {
        await requireChats(options.chats).sendMessage(
          runId,
          channelId,
          message,
          done,
        );
        return result({ status: "accepted" as const });
      }),
  );

  server.registerTool(
    "getMessage",
    {
      description:
        "Read one message in full, by its id, from a channel you are subscribed to or a public channel. Use it for a message your prompt marks as trimmed.",
      inputSchema: getMessageInput(ids),
      outputSchema: getMessageOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId, messageId }) =>
      runTool(warn, () =>
        result({
          message: requireChats(options.chats).getMessage(runId, messageId),
        }),
      ),
  );

  server.registerTool(
    "getMessages",
    {
      description:
        "Read up to size messages of a channel you are subscribed to or a public channel, oldest first. Without before, the latest; with before, the ones before that message id. For older messages, pass the first returned messageId as before.",
      inputSchema: getMessagesInput(ids),
      outputSchema: getMessagesOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId, channelId, before, size }) =>
      runTool(warn, () =>
        result({
          messages: requireChats(options.chats).getMessages(runId, channelId, {
            ...(before === undefined ? {} : { before }),
            size,
          }),
        }),
      ),
  );

  server.registerTool(
    "listChannels",
    {
      description:
        "List the public channels and the channels you are in: each one's id, name, whether it is public, whether you are in it, its bots, its topic when it has one, and when its last message was.",
      inputSchema: listChannelsInput(ids),
      outputSchema: listChannelsOutput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId }) =>
      runTool(warn, () =>
        result({ channels: requireChats(options.chats).listChannels(runId) }),
      ),
  );

  server.registerTool(
    "joinChannel",
    {
      description:
        "Join a public channel, or change how you are notified in one you are in. You cannot join a private channel.",
      inputSchema: joinChannelInput(ids),
      outputSchema: joinChannelOutput,
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId, channelId, notify }) =>
      runTool(warn, async () =>
        result(
          await requireChats(options.chats).joinChannel(
            runId,
            channelId,
            notify,
          ),
        ),
      ),
  );

  server.registerTool(
    "leaveChannel",
    {
      description:
        "Leave a public channel you are in. You are no longer notified there; you can still read it, and a message you send there joins it again.",
      inputSchema: leaveChannelInput(ids),
      outputSchema: leaveChannelOutput,
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ runId, channelId }) =>
      runTool(warn, async () =>
        result(
          await requireChats(options.chats).leaveChannel(runId, channelId),
        ),
      ),
  );

  server.registerTool(
    "stelis_run_tool",
    {
      description:
        "Call one of the bot's tools from the session identified by runId, validating input against its schema. Query tools return their answer as result and save nothing. Command tools return commandId, status (done, rejected, failed or pending), caused events, and an optional result or reason directly. Only done confirms completion. A pending command is still running; check saved state before retrying a change. Invalid input comes back as an error with the issues to correct.",
      inputSchema: runToolInput(ids),
      outputSchema: runToolOutput,
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ runId, tool, input }, context) =>
      runTool(warn, async () =>
        result(
          await requireChats(options.chats).runTool(
            runId,
            tool,
            input,
            context.mcpReq.signal,
          ),
        ),
      ),
  );

  const botRunId = botSessionRun(options);
  const sessionTools: [string, McpTool, string][] = [
    [
      "finishStage",
      FinishStage,
      "From the session of a workflow stage: report that the work of the stage is finished. The workflow then starts its next stage, so call it once, as the last thing you do. Do not call it to ask something: end your turn with the question.",
    ],
    [
      "answerStage",
      AnswerStage,
      "Answer the session of a workflow stage that ended its turn without finishing, by the step id the message about it names. The session resumes with your message.",
    ],
    [
      "skipStage",
      SkipStage,
      "Go on without a workflow stage whose bot stopped before its work was finished, by the step id the message about it names. The next stage is told that it is missing.",
    ],
    ...(botRunId !== undefined
      ? [
          [
            PROFILE_TOOL,
            WriteBotProfile,
            "Save your profile: the instructions that start every session you begin from now on. Pass the whole profile; it replaces the one before.",
          ] as [string, McpTool, string],
        ]
      : []),
  ];
  for (const [name, tool, description] of sessionTools) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: mcpToolInput(tool),
        outputSchema: runToolOutput,
        annotations: {
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      (input, context) =>
        runTool(warn, async () => {
          if (options.log === undefined || options.router === undefined) {
            throw new ToolFailure(
              "no_command_router",
              "This server has no command router for MCP tools.",
            );
          }
          return result(
            await sendTool(
              {
                log: options.log,
                router: options.router,
                queries: options.queries,
              },
              tool,
              input,
              { origin: "mcp", runId: options.session?.runId },
              context.mcpReq.signal,
            ),
          );
        }),
    );
  }

  if (botRunId !== undefined) {
    const threadTools: [ThreadToolName, z.ZodType, string][] = [
      [
        "openThread",
        OpenThread.schema,
        "Open a thread from this channel for one piece of work: a channel of its own with the bots you put in it, which the user reads and writes in beside this conversation. A bot has a session of its own there and sees none of this conversation. Forward the messages in which the user asked for the work, by the ids your prompt gives them, and add in message only what those do not say. Put yourself in bots to do the work yourself in such a session. You are in the thread either way: you can read it and write in it, and a mention there starts a session of yours. When a bot reports the work there as finished, its report comes to you here as a system message. A thread opens no thread of its own.",
      ],
      [
        "forwardMessages",
        ForwardMessages.schema,
        "Forward messages the user wrote in this channel to a thread you opened from it, when they are about the work there. They stay here too, and the thread has them in the user's name, which starts its bots as a message the user writes there does. A resolved thread opens again.",
      ],
      [
        "setThreadStatus",
        SetThreadStatus.schema,
        "Set the status of a thread you are in, with where the work stands in one line: resolved once nothing is left to do there, open otherwise. The user sees both in the list of threads. A message the user writes in a resolved thread opens it again.",
      ],
      [
        "setSubscription",
        SetSubscription.schema,
        "In a thread you opened: add a bot, change whether a bot is notified of every message the user writes there (all) or only of the ones that mention it (mentions), or take a bot out (off).",
      ],
    ];
    for (const [name, schema, description] of threadTools) {
      server.registerTool(
        name,
        {
          description,
          inputSchema: schemaInput(schema),
          outputSchema: runToolOutput,
          annotations: {
            destructiveHint: true,
            idempotentHint: name !== "openThread" && name !== "forwardMessages",
            openWorldHint: false,
          },
        },
        (input, context) =>
          runTool(warn, async () =>
            result(
              await requireChats(options.chats).runThreadTool(
                botRunId,
                name,
                input,
                context.mcpReq.signal,
              ),
            ),
          ),
      );
    }

    const triggerTools: [TriggerToolName, z.ZodType, string][] = [
      [
        "listTriggers",
        z.object({}),
        "List the events you may set a trigger on, each with how to find what changed and the fields of its payload, and the triggers you have set, each with whether it is paused.",
      ],
      [
        "setTrigger",
        SetBotTrigger.schema,
        `Set a trigger that starts a session of yours: on an event of the app, after no matching event has come for quiet seconds, or on a schedule. The session starts with a system message that says your message and, for an event, the event and since when it happened. The session that reads the message may not be the one that sets the trigger, so write the message in full. Setting a name again replaces that trigger, and resumes it when it is paused. A trigger that fires more than ${TRIGGER_FIRES_PER_HOUR} times in an hour is paused.`,
      ],
      [
        "removeTrigger",
        RemoveBotTrigger.schema.pick({ name: true }),
        "Remove one of your triggers by its name.",
      ],
    ];
    for (const [name, schema, description] of triggerTools) {
      server.registerTool(
        name,
        {
          description,
          inputSchema: schemaInput(schema),
          outputSchema: runToolOutput,
          annotations:
            name === "listTriggers"
              ? {
                  readOnlyHint: true,
                  idempotentHint: true,
                  openWorldHint: false,
                }
              : {
                  destructiveHint: true,
                  idempotentHint: true,
                  openWorldHint: false,
                },
        },
        (input, context) =>
          runTool(warn, async () =>
            result(
              await requireChats(options.chats).runTriggerTool(
                botRunId,
                name,
                input,
                context.mcpReq.signal,
              ),
            ),
          ),
      );
    }
  }

  const allowed =
    botRunId === undefined
      ? undefined
      : requireChats(options.chats).toolsForRun(botRunId);
  for (const tool of options.mcp?.tools ?? []) {
    if (
      allowed !== undefined &&
      !allowed.some((listed) => toolDef(listed) === toolDef(tool))
    ) {
      continue;
    }
    server.registerTool(
      toolName(tool),
      {
        description: tool.schema.description ?? defaultDescription(tool),
        inputSchema: mcpToolInput(tool),
        outputSchema: runToolOutput,
        annotations: isQueryDef(tool)
          ? { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
          : {
              destructiveHint: true,
              idempotentHint: false,
              openWorldHint: false,
            },
      },
      (input, context) =>
        runTool(warn, async () => {
          const runId = options.session?.runId;
          if (botRunId !== undefined) {
            return result(
              await requireChats(options.chats).runTool(
                botRunId,
                toolName(tool),
                input,
                context.mcpReq.signal,
              ),
            );
          }
          if (
            options.log === undefined ||
            (options.router === undefined && !isQueryDef(tool))
          ) {
            throw new ToolFailure(
              "no_command_router",
              "This server has no command router for MCP tools.",
            );
          }
          return result(
            await sendTool(
              {
                log: options.log,
                router: options.router,
                queries: options.queries,
              },
              tool,
              input,
              { origin: "mcp", runId },
              context.mcpReq.signal,
            ),
          );
        }),
    );
  }

  return server;
}

function botSessionRun(options: StelisMcpToolsOptions): string | undefined {
  const runId = options.session?.runId;
  if (runId === undefined || options.chats === undefined) {
    return undefined;
  }
  try {
    options.chats.sessionOf(runId);
    return runId;
  } catch (error) {
    if (error instanceof NotABotSession) {
      return undefined;
    }
    throw error;
  }
}

function defaultDescription(tool: McpTool): string {
  if (isQueryDef(tool)) {
    return `Read ${tool.name}. Returns its answer as result; nothing is saved.`;
  }
  return `Send ${tool.name}. Returns commandId, status, caused events and an optional result or reason. Only done confirms completion; a pending command is still running, so check saved state before retrying it.`;
}

function requireChats(chats: ChatService | undefined): ChatService {
  if (chats === undefined) {
    throw new ToolFailure("no_bots", "This server hosts no bots.");
  }
  return chats;
}

class ToolFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ToolFailure";
    this.code = code;
  }
}

function result<T extends object>(structuredContent: T): CallToolResult {
  const text = JSON.stringify(structuredContent, null, 2);
  return {
    content: [{ type: "text", text }],
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  };
}

async function runTool(
  warn: (message: string) => void,
  operation: () => CallToolResult | Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await operation();
  } catch (error) {
    const failure = toolFailure(error);
    if (failure.code === "internal") {
      warn(`MCP tool failed: ${reason(error)}`);
    }
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
    };
  }
}

function toolFailure(error: unknown): {
  code: string;
  message: string;
  details?: unknown;
} {
  if (error instanceof UnknownRun) {
    return { code: "unknown_run", message: error.message };
  }
  if (error instanceof ToolFailure) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof UnknownBot) {
    return { code: "unknown_bot", message: error.message };
  }
  if (error instanceof UnknownChannel) {
    return { code: "unknown_channel", message: error.message };
  }
  if (error instanceof UnknownMessage) {
    return { code: "unknown_message", message: error.message };
  }
  if (error instanceof NotSubscribed) {
    return { code: "not_subscribed", message: error.message };
  }
  if (error instanceof ChannelNotPublic) {
    return { code: "private_channel", message: error.message };
  }
  if (error instanceof UnknownProcessManager) {
    return { code: "unknown_process_manager", message: error.message };
  }
  if (error instanceof UnknownTool) {
    return { code: "unknown_tool", message: error.message };
  }
  if (error instanceof NotABotSession) {
    return { code: "not_a_session", message: error.message };
  }
  if (error instanceof QueryRefused) {
    return { code: error.code, message: error.message, details: error.details };
  }
  if (error instanceof QueryRejected) {
    return { code: "query_rejected", message: error.message };
  }
  if (error instanceof ToolInputError) {
    return {
      code: "invalid_tool_input",
      message: error.message,
      details: error.issues,
    };
  }
  if (error instanceof RunAlreadyTerminal) {
    return { code: "run_already_terminal", message: error.message };
  }
  if (error instanceof CommandNotRunning) {
    return { code: "command_not_running", message: error.message };
  }
  if (error instanceof CompletionValidationError) {
    return {
      code: "invalid_completion_data",
      message: error.message,
      details: error.issues,
    };
  }
  if (isAbortError(error)) {
    return { code: "cancelled", message: "The tool call was cancelled." };
  }
  return { code: "internal", message: "The tool call failed." };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

export function mcpToolInput(tool: McpTool): StandardSchemaWithJSON {
  return schemaInput(tool.schema);
}

function schemaInput(input: z.ZodType): StandardSchemaWithJSON {
  const { schema } = inspectInputSchema(input);
  const deferToCommandValidation = (value: unknown) => ({ value });
  return {
    "~standard": {
      version: 1,
      vendor: "stelis",
      validate: deferToCommandValidation,
      jsonSchema: { input: () => schema, output: () => schema },
    },
  };
}
