import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type {
  CommandOutcome,
  PendingCommand,
  PendingQuery,
  QueryRegistry,
} from "../../eventsourcing/definitions/command.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { createLogGetState } from "../../eventsourcing/services/get-state.js";
import { Queries } from "../../eventsourcing/services/queries.js";
import { withSender } from "../../eventsourcing/services/send-scope.js";
import {
  CommandClaimed,
  CronTriggered,
} from "../../system/events/stelis-events.js";
import {
  commandEnd,
  isHandlerEnd,
} from "../../system/projections/command-end.js";
import type { ResolvedGroup } from "../../config/services/config.js";
import type { RunLogSink } from "../ports/run-log.js";
import {
  handlerOrigin,
  isQueryHandler,
  processManagerOrigin,
  processManagerTriggers,
  type HandlerContext,
  type HandlerDef,
  type HandlerResult,
  type Lineage,
  type ProcessManagerContext,
  type ProcessManagerDef,
  type SendCommand,
} from "../definitions/reaction.js";
import { reason } from "../../../shared/reason.js";
import { logText } from "./reaction-router.js";
import { note } from "./run-log-recorder.js";

export type CommandAnswer =
  | { status: "done"; result?: HandlerResult }
  | { status: "rejected" | "failed"; reason: string };

export type ProcessManagerAnswer =
  | { status: "declined" }
  | { status: "succeeded"; processManagerId: string }
  | { status: "failed"; processManagerId: string; reason: string };

export interface FunctionGroupOptions {
  log: EventLog;
  group: ResolvedGroup;
  queries: QueryRegistry;
  getState?: GetState;
  runLogs?: RunLogSink;
  pollMs?: number;
  warn?: (message: string) => void;
}

interface Call {
  appended: boolean;
  lines: string[];
}

const DEFAULT_POLL_MS = 250;

export class FunctionGroup {
  readonly #log: EventLog;
  readonly #getState: GetState;
  readonly #runLogs: RunLogSink | undefined;
  readonly #pollMs: number;
  readonly #warn: (message: string) => void;
  readonly #handlers = new Map<string, HandlerDef>();
  readonly #processManagers: ReadonlyMap<string, ProcessManagerDef>;
  readonly #queries: Queries;
  readonly #answers: ReadonlySet<string>;

  constructor(options: FunctionGroupOptions) {
    this.#log = options.log;
    this.#getState = options.getState ?? createLogGetState(options.log);
    this.#runLogs = options.runLogs;
    this.#pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.#warn = options.warn ?? (() => {});
    const { handlers, processManagers } = options.group;
    for (const def of handlers) {
      if (!isQueryHandler(def)) {
        this.#handlers.set(def.trigger.name, def);
      }
    }
    this.#processManagers = new Map(Object.entries(processManagers));
    this.#answers = new Set(
      handlers.filter(isQueryHandler).map((def) => def.trigger.name),
    );
    this.#queries = new Queries({
      queries: options.queries,
      handlers,
      getState: this.#getState,
      warn: this.#warn,
    });
  }

  handles(command: string): boolean {
    return this.#handlers.has(command);
  }

  answers(query: string): boolean {
    return this.#answers.has(query);
  }

  runsProcessManager(name: string): boolean {
    return this.#processManagers.has(name);
  }

  triggers(name: string, trigger: Envelope): boolean {
    const def = this.#processManagers.get(name);
    if (def === undefined || trigger.kind !== "event") {
      return false;
    }
    return processManagerTriggers(def).some((listed) =>
      listed.kind === "event"
        ? listed.name === trigger.type
        : CronTriggered.is(trigger) &&
          trigger.payload.processManager === name &&
          trigger.payload.expression === listed.expression,
    );
  }

  async command(
    command: Envelope,
    signal: AbortSignal,
  ): Promise<CommandAnswer> {
    const def = this.#handlers.get(command.type);
    if (def === undefined) {
      throw new Error(
        `Command "${command.type}" is not handled in this group.`,
      );
    }
    const name = def.trigger.name;
    const lineage = lineageOf(handlerOrigin(name), command);
    const call: Call = { appended: false, lines: [] };
    const ctx: HandlerContext = {
      getState: this.#getState,
      emit: async (pending, options) => {
        const [envelope] = await this.#log.append(pending, {
          ...lineage,
          ...options,
        });
        call.appended = true;
        return envelope!;
      },
      log: logger(call, `handler for ${name} (${command.id})`),
      runs: {
        succeed: () =>
          Promise.reject(
            new Error("A handler in a function group completes no runs."),
          ),
        fail: () =>
          Promise.reject(
            new Error("A handler in a function group completes no runs."),
          ),
      },
      sendCommand: this.#sender(lineage, call, signal),
      signal,
      kill: () =>
        Promise.reject(new Error("A function group runs no steps to kill.")),
    };
    try {
      const value = await withSender(ctx.sendCommand, () =>
        def.handler(command, ctx),
      );
      const result = isJsonObject(value) ? value : undefined;
      const parsed =
        value === undefined ? undefined : def.trigger.result?.safeParse(result);
      if (parsed !== undefined && !parsed.success) {
        return {
          status: call.appended ? "failed" : "rejected",
          reason: `Handler for "${name}" returned no valid result: ${z.prettifyError(parsed.error)}`,
        };
      }
      return { status: "done", ...(result === undefined ? {} : { result }) };
    } catch (err) {
      const why = reason(err);
      this.#warn(`Handler for "${name}" failed: ${why}`);
      return { status: call.appended ? "failed" : "rejected", reason: why };
    } finally {
      await this.#flush(command.id, call);
    }
  }

  async processManager(
    name: string,
    trigger: Envelope,
    signal: AbortSignal,
  ): Promise<ProcessManagerAnswer> {
    const def = this.#processManagers.get(name);
    if (def === undefined) {
      throw new Error(`Process manager "${name}" is not in this group.`);
    }
    if (!this.triggers(name, trigger)) {
      throw new Error(
        `"${trigger.type}" does not trigger process manager "${name}".`,
      );
    }
    if (!this.#accepts(name, def, trigger)) {
      return { status: "declined" };
    }
    const processManagerId = uuidv7();
    const lineage = lineageOf(
      processManagerOrigin(name),
      trigger,
      processManagerId,
    );
    const call: Call = { appended: false, lines: [] };
    const ctx: ProcessManagerContext = {
      getState: this.#getState,
      log: logger(call, `process manager "${name}" (${processManagerId})`),
      sendCommand: this.#sender(lineage, call, signal),
      signal,
      processManagerId,
    };
    try {
      await withSender(ctx.sendCommand, () => def.handler(trigger, ctx));
      return { status: "succeeded", processManagerId };
    } catch (err) {
      const why = reason(err);
      this.#warn(
        `Process manager "${name}" instance ${processManagerId} failed: ${why}`,
      );
      return { status: "failed", processManagerId, reason: why };
    } finally {
      await this.#flush(processManagerId, call);
    }
  }

  query(pending: PendingQuery, signal: AbortSignal): Promise<unknown> {
    if (!this.answers(pending.type)) {
      throw new Error(`Query "${pending.type}" is not answered in this group.`);
    }
    return this.#queries.query(pending, signal);
  }

  #accepts(name: string, def: ProcessManagerDef, trigger: Envelope): boolean {
    if (def.where === undefined) {
      return true;
    }
    try {
      return def.where(trigger);
    } catch (err) {
      this.#warn(
        `Process manager "${name}" could not judge "${trigger.type}" as a trigger: ${reason(err)}`,
      );
      return false;
    }
  }

  #sender(lineage: Lineage, call: Call, signal: AbortSignal): SendCommand {
    return (async (command: PendingCommand, options?: { await?: boolean }) => {
      signal.throwIfAborted();
      const [envelope] = await this.#log.append(command, lineage);
      call.appended = true;
      if (options?.await === false) {
        return envelope!;
      }
      return this.#outcome(envelope!, signal);
    }) as SendCommand;
  }

  async #outcome(
    command: Envelope,
    signal: AbortSignal,
  ): Promise<CommandOutcome> {
    let from = command.position;
    while (true) {
      for await (const entry of this.#log.read({
        fromPosition: from,
        correlationId: command.correlationId,
      })) {
        from = entry.position;
        const ended = commandEnd(entry);
        if (ended?.commandId !== command.id) {
          continue;
        }
        const { cancelled: _, ...end } = ended.end as typeof ended.end & {
          cancelled?: true;
        };
        return {
          command,
          ...end,
          caused:
            end.status === "rejected" ? [] : await this.#causedBy(command),
        };
      }
      await pause(this.#pollMs, signal, command);
    }
  }

  async #causedBy(command: Envelope): Promise<Envelope[]> {
    const caused: Envelope[] = [];
    for await (const entry of this.#log.read({
      fromPosition: command.position,
    })) {
      if (
        entry.causationId === command.id &&
        !isHandlerEnd(entry) &&
        !CommandClaimed.is(entry)
      ) {
        caused.push(entry);
      }
    }
    return caused;
  }

  async #flush(key: string, call: Call): Promise<void> {
    if (this.#runLogs === undefined || call.lines.length === 0) {
      return;
    }
    try {
      await this.#runLogs.append(key, call.lines);
    } catch (err) {
      this.#warn(`Saving the log lines of ${key} failed: ${reason(err)}`);
    }
  }
}

function lineageOf(
  origin: string,
  trigger: Envelope,
  processManagerId?: string,
): Lineage {
  return {
    origin,
    ...(processManagerId === undefined ? {} : { processManagerId }),
    correlationId: trigger.correlationId,
    causationId: trigger.id,
  };
}

function logger(call: Call, source: string): HandlerContext["log"] {
  return (...values) => {
    if (call.lines.length === 0) {
      call.lines.push(note(source));
    }
    call.lines.push(`${values.map(logText).join(" ")}\n`);
  };
}

function isJsonObject(value: unknown): value is HandlerResult {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pause(
  ms: number,
  signal: AbortSignal,
  command: Envelope,
): Promise<void> {
  const timedOut = () =>
    new Error(
      `"${command.type}" (${command.id}) had not ended when the request's time limit came.`,
    );
  if (signal.aborted) {
    return Promise.reject(timedOut());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(timedOut());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
