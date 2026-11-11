import { isQueryDef, commandReply, type CommandOutcome, type PendingCommand } from "./command.js";
import type { Envelope } from "./event.js";
import type { AppendOptions, EventLog } from "./event-log.js";
import type { Queries } from "./queries.js";
import { parseToolInput, toolName, type BotTool } from "../bots/bot.js";
import { ToolInputError } from "../runs/errors.js";

export const COMMAND_WAIT_MS = 2_000;

export interface CommandRouter {
  handles(command: string): boolean;
  awaitCommand(command: Envelope, signal: AbortSignal): Promise<CommandOutcome>;
}

export interface SendAndAwaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type BotToolResult =
  | ({ commandId: string } & Omit<CommandOutcome, "command">)
  | { commandId?: undefined; result: Record<string, unknown> };

export async function sendAndAwait(
  log: EventLog,
  router: CommandRouter | undefined,
  command: PendingCommand,
  metadata: AppendOptions,
  options: SendAndAwaitOptions = {},
): Promise<CommandOutcome> {
  const [envelope] = await log.append(command, metadata);
  if (router === undefined || !router.handles(envelope!.type)) {
    return { command: envelope!, status: "pending", caused: [] };
  }
  return await bounded(options, (signal) => router.awaitCommand(envelope!, signal));
}

export interface ToolTargets {
  log: EventLog;
  router?: CommandRouter;
  queries?: Queries;
}

export async function sendTool(
  { log, router, queries }: ToolTargets,
  tool: BotTool,
  input: unknown,
  metadata: AppendOptions,
  signal: AbortSignal,
): Promise<BotToolResult> {
  const parsed = parseToolInput(tool, input);
  if (!parsed.success) throw new ToolInputError(toolName(tool), parsed.issues);
  if (isQueryDef(tool)) {
    if (queries === undefined)
      throw new Error(`This server answers no queries, so not "${tool.name}".`);
    return {
      result: await queries.query<Record<string, unknown>>(
        { kind: "query", type: tool.name, payload: input },
        signal,
      ),
    };
  }
  if (router === undefined)
    throw new Error(`This server has no command router, so not "${toolName(tool)}".`);
  const command: PendingCommand = { kind: "command", type: tool.name, payload: input };
  const outcome = await sendAndAwait(log, router, command, metadata, { signal });
  return commandReply(outcome.command.id, outcome);
}

async function bounded<T>(
  { signal, timeoutMs = COMMAND_WAIT_MS }: SendAndAwaitOptions,
  wait: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, COMMAND_WAIT_MS));
  try {
    return await wait(
      signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal]),
    );
  } finally {
    clearTimeout(timer);
  }
}
