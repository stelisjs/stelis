import type { PendingCommand } from "./command.js";
import { isReservedEventName, type Envelope } from "./event.js";
import type { AppendOptions, EventLog } from "./event-log.js";
import { namesStoredSecret } from "./secret-ref.js";
import { AppendRefused } from "../runs/errors.js";
import { HANDLER_ORIGIN_PREFIX, processManagerNameFromOrigin } from "../runs/reaction.js";

export interface ExternalEntry {
  type: string;
  payload: unknown;
  origin?: string;
  runId?: string;
  correlationId?: string;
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
    command: { kind: "command", ...checked(log, entry) },
    metadata: metadata(entry, defaultOrigin),
  };
}

function metadata(entry: ExternalEntry, defaultOrigin: string): AppendOptions {
  return { origin: entry.origin ?? defaultOrigin, ...runOf(entry), external: true };
}

function checked(
  log: EventLog,
  { type, payload }: ExternalEntry,
): { type: string; payload: unknown } {
  if (isReservedEventName(type) && !log.has("command", type)) {
    throw new AppendRefused(
      "reserved_command_type",
      `Command type "${type}" is a system command and cannot be sent.`,
    );
  }
  const def = log.definition("command", type);
  if (def === undefined) {
    throw new AppendRefused(
      "unknown_command_type",
      `Command type "${type}" is not in the registry.`,
    );
  }
  if (namesStoredSecret(def.schema, payload)) {
    throw new AppendRefused(
      "secret_ref_refused",
      `Command "${type}" names a stored secret. Over HTTP a secret field takes the value itself.`,
    );
  }
  const validated = def.schema.safeParse(payload);
  if (!validated.success) {
    throw new AppendRefused(
      "invalid_payload",
      `Invalid payload for command "${type}".`,
      validated.error.issues,
    );
  }
  return { type, payload: validated.data };
}

function checkOrigin(origin: string | undefined): void {
  if (origin === undefined) {
    return;
  }
  if (processManagerNameFromOrigin(origin) !== undefined) {
    throw new AppendRefused(
      "reserved_origin",
      `Origin "${origin}" is reserved for process manager instances.`,
    );
  }
  if (origin.startsWith(HANDLER_ORIGIN_PREFIX)) {
    throw new AppendRefused("reserved_origin", `Origin "${origin}" is reserved for handlers.`);
  }
}

function runOf({
  runId,
  correlationId,
}: ExternalEntry): Pick<ExternalEntry, "runId" | "correlationId"> {
  return { runId, correlationId };
}
