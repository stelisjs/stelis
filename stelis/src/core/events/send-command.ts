import {
  isCommandDef,
  isQueryDef,
  commandReply,
  type CommandOutcome,
  type PendingCommand,
} from "./command.js";
import type { Envelope } from "./event.js";
import type { AppendOptions, EventLog } from "./event-log.js";
import type { Queries } from "./queries.js";
import { parseToolInput, toolName, toolTrigger, type BotTool } from "../bots/bot.js";
import { ToolInputError } from "../runs/errors.js";

export const COMMAND_WAIT_MS = 25_000;

export interface CommandRouter {
  handles(command: string): boolean;
  awaitCommand(command: Envelope, signal: AbortSignal): Promise<CommandOutcome>;
  instanceFor(
    triggerEventId: string,
    signal: AbortSignal,
  ): Promise<{ workflowId: string } | undefined>;
}

export interface SendAndAwaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type BotToolResult =
  | { commandId: string; workflowId: string }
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
  const command: PendingCommand = { kind: "command", type: toolTrigger(tool).name, payload: input };
  if (isCommandDef(tool)) {
    const outcome = await sendAndAwait(log, router, command, metadata, { signal });
    return commandReply(outcome.command.id, outcome);
  }
  const [envelope] = await log.append(command, metadata);
  const instance = await bounded({ signal }, (bound) => router.instanceFor(envelope!.id, bound));
  if (instance === undefined) {
    throw new Error(`Workflow tool "${toolName(tool)}" did not start for command ${envelope!.id}.`);
  }
  return { commandId: envelope!.id, workflowId: instance.workflowId };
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
