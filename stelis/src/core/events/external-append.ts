import type { PendingCommand } from "./command.js";
import { isReservedEventName, type Envelope, type EventKind } from "./event.js";
import type { AppendOptions, EventLog } from "./event-log.js";
import { namesStoredSecret } from "./secret-ref.js";
import { AppendRefused } from "../runs/errors.js";
import { HANDLER_ORIGIN_PREFIX, workflowNameFromOrigin } from "../runs/workflow.js";

export interface ExternalEntry {
  type: string;
  payload: unknown;
  origin?: string;
  runId?: string;
  correlationId?: string;
}

type RunLineage = Pick<ExternalEntry, "runId" | "correlationId">;

export async function emitExternal(
  log: EventLog,
  entry: ExternalEntry,
  defaultOrigin: string,
): Promise<Envelope> {
  checkOrigin(entry.origin);
  const [envelope] = await log.append(checked(log, "event", entry), metadata(entry, defaultOrigin));
  return envelope!;
}

export async function emitExternalBatch(
  log: EventLog,
  entries: readonly ExternalEntry[],
  defaultOrigin: string,
): Promise<Envelope[]> {
  const named = new Set(entries.flatMap((one) => (one.origin === undefined ? [] : [one.origin])));
  if (named.size > 1) {
    throw new AppendRefused(
      "mixed_origins",
      `One append carries one origin, and this batch names ${named.size}: ` +
        [...named].map((origin) => `"${origin}"`).join(", ") +
        ".",
    );
  }
  const [origin] = named;
  checkOrigin(origin);

  const runs = new Map<string, RunLineage>();
  for (const one of entries) {
    const run = runOf(one);
    if (Object.values(run).some((field) => field !== undefined)) {
      runs.set(JSON.stringify(run), run);
    }
  }
  if (runs.size > 1) {
    throw new AppendRefused(
      "mixed_runs",
      `One append belongs to one run, and this batch names ${runs.size}: ` +
        [...runs.values()].map(describeRun).join("; ") +
        ".",
    );
  }
  const [run] = runs.values();

  const pending = entries.map((one, at) => checked(log, "event", one, at));
  return await log.append(pending, { origin: origin ?? defaultOrigin, ...run, external: true });
}

export async function sendExternal(
  log: EventLog,
  entry: ExternalEntry,
  defaultOrigin: string,
): Promise<Envelope> {
  const { command, metadata } = externalCommand(log, entry, defaultOrigin);
  const [envelope] = await log.append(command, metadata);
  return envelope!;
}

export function externalCommand(
  log: EventLog,
  entry: ExternalEntry,
  defaultOrigin: string,
): { command: PendingCommand; metadata: AppendOptions } {
  checkOrigin(entry.origin);
  return {
    command: { kind: "command", ...checked(log, "command", entry) },
    metadata: metadata(entry, defaultOrigin),
  };
}

function metadata(entry: ExternalEntry, defaultOrigin: string): AppendOptions {
  return { origin: entry.origin ?? defaultOrigin, ...runOf(entry), external: true };
}

function checked(
  log: EventLog,
  kind: EventKind,
  { type, payload }: ExternalEntry,
  at?: number,
): { type: string; payload: unknown } {
  const where = at === undefined ? "" : ` at index ${at}`;
  const Noun = kind === "event" ? "Event" : "Command";

  if (isReservedEventName(type) && !(kind === "command" && log.has("command", type))) {
    throw new AppendRefused(
      kind === "event" ? "reserved_event_type" : "reserved_command_type",
      `${Noun} type "${type}"${where} is a system ${kind} and cannot be ${kind === "event" ? "emitted" : "sent"}.`,
    );
  }
  const def = log.definition(kind, type);
  if (def === undefined) {
    throw new AppendRefused(
      kind === "event" ? "unknown_event_type" : "unknown_command_type",
      `${Noun} type "${type}"${where} is not in the registry.`,
    );
  }
  if (namesStoredSecret(def.schema, payload)) {
    throw new AppendRefused(
      "secret_ref_refused",
      `${Noun} "${type}"${where} names a stored secret. Over HTTP a secret field takes the value itself.`,
    );
  }
  const validated = def.schema.safeParse(payload);
  if (!validated.success) {
    throw new AppendRefused(
      "invalid_payload",
      `Invalid payload for ${kind} "${type}"${where}.`,
      validated.error.issues,
    );
  }
  return { type, payload: validated.data };
}

function checkOrigin(origin: string | undefined): void {
  if (origin === undefined) return;
  if (workflowNameFromOrigin(origin) !== undefined) {
    throw new AppendRefused(
      "reserved_origin",
      `Origin "${origin}" is reserved for workflow instances.`,
    );
  }
  if (origin.startsWith(HANDLER_ORIGIN_PREFIX)) {
    throw new AppendRefused("reserved_origin", `Origin "${origin}" is reserved for handlers.`);
  }
}

function runOf({ runId, correlationId }: RunLineage): RunLineage {
  return { runId, correlationId };
}

function describeRun({ runId, correlationId }: RunLineage): string {
  return [
    runId === undefined ? undefined : `run "${runId}"`,
    correlationId === undefined ? undefined : `correlation "${correlationId}"`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
}
