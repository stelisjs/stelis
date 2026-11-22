import type { Envelope } from "../core/eventsourcing/definitions/event.js";
import { parseFlags } from "./args.js";
import { formatRows, recordSummary } from "./run-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface EventsOptions {
  type?: string[];
  from?: string;
  last?: string;
  json?: boolean;
  server?: string;
}

const DEFAULT_LAST = 20;

type WireEnvelope = Omit<Envelope, "timestamp"> & { timestamp: string };

export async function events(
  tokens: readonly string[],
  options: EventsOptions = {},
): Promise<void> {
  const { positionals, flags } = parseFlags(tokens);
  if (positionals.length > 0) {
    throw new CliError(
      `\`stelis events\` takes no arguments (got "${positionals[0]}"). ` +
        `Narrow it with --type <type> or --<field> <value>.`,
    );
  }

  const from = parseCount(options.from, "--from", 0);
  const last =
    options.last === undefined
      ? from === undefined
        ? DEFAULT_LAST
        : undefined
      : parseCount(options.last, "--last", 1);

  const baseUrl = await resolveBaseUrl(options.server);
  const query = eventsQueryString({
    types: options.type ?? [],
    from,
    last,
    fields: flags,
  });
  const body = await request<{ events: WireEnvelope[] }>(
    baseUrl,
    `/api/events${query}`,
  );
  const selected = body?.events ?? [];

  if (options.json) {
    console.log(JSON.stringify(selected, null, 2));
    return;
  }
  print(selected);
}

export interface EventsQuery {
  types: readonly string[];
  from?: number;
  last?: number;
  fields: ReadonlyMap<string, string>;
}

const RESERVED_QUERY_PARAMETERS = ["from", "types", "limit"];

export function eventsQueryString(query: EventsQuery): string {
  const collision = [...query.fields.keys()].find((field) =>
    RESERVED_QUERY_PARAMETERS.includes(field),
  );
  if (collision !== undefined) {
    throw new CliError(
      `\`stelis events\` cannot filter on a payload field named "${collision}". ` +
        `Select it from \`--json\` output with jq instead.`,
    );
  }

  const params = new URLSearchParams();
  for (const type of query.types) {
    params.append("types", type);
  }
  if (query.from !== undefined) {
    params.set("from", String(query.from));
  }
  if (query.last !== undefined) {
    params.set("limit", String(query.last));
  }
  for (const [field, value] of query.fields) {
    params.set(field, value);
  }
  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

function parseCount(
  value: string | undefined,
  flag: string,
  minimum: number,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new CliError(
      `${flag} takes an integer of at least ${minimum}, got "${value}".`,
    );
  }
  return parsed;
}

function print(selected: readonly WireEnvelope[]): void {
  if (selected.length === 0) {
    console.log("no events match.");
    return;
  }
  const rows = formatRows([
    ["POSITION", "TYPE", "TIME", "PAYLOAD"],
    ...selected.map((event) => [
      String(event.position),
      event.type,
      event.timestamp,
      payloadSummary(event.payload),
    ]),
  ]);
  for (const row of rows) {
    console.log(row);
  }
}

function payloadSummary(payload: unknown): string {
  if (
    typeof payload === "object" &&
    payload !== null &&
    !Array.isArray(payload)
  ) {
    return recordSummary(payload as Record<string, unknown>);
  }
  return JSON.stringify(payload);
}
