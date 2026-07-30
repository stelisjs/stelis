// `orchid feeder <path>`: the feeder file `orchid start` would have hosted, run as
// its own process against the server's HTTP API. Same contract, other transport —
// so a feeder is written once and composed or decomposed at will.

import type { Envelope } from "../event-store/event.js";
import { feederOrigin, type FeederContext } from "../feeders/feeder.js";
import { FeederLoadError, loadFeeder } from "../feeders/feeder-module.js";
import { CliError, EXIT_FAILURE, request, resolveBaseUrl } from "./shared.js";

export interface FeederOptions {
  server?: string;
}

/**
 * Runs the feeder until it returns, it fails, or SIGINT/SIGTERM aborts its signal.
 * A failure propagates: the shell or supervisor that started the process is the
 * restart policy here, not Orchid.
 */
export async function feeder(path: string, options: FeederOptions): Promise<void> {
  const def = await loadFeederOrExplain(path);
  const baseUrl = await resolveBaseUrl(options.server);

  const controller = new AbortController();
  // Registering a handler at all replaces Node's own termination, so a feeder that
  // ignores its signal would outlive every interrupt: the second one exits.
  const onSignal = (signal: NodeJS.Signals) => {
    if (controller.signal.aborted) {
      console.error(`\nSecond ${signal} — exiting immediately.`);
      process.exit(EXIT_FAILURE);
    }
    controller.abort();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, onSignal);

  console.log(`feeder ${def.name} → ${baseUrl}`);
  try {
    await def.start(httpFeederContext(baseUrl, def.name, controller.signal));
  } finally {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.off(signal, onSignal);
    // A feeder that returned may still have work in flight against the signal it
    // was handed; aborting lets that go before the process exits.
    controller.abort();
  }
}

// The HTTP-backed context: `emit` posts an event, `events.read` fetches history.
function httpFeederContext(
  baseUrl: string,
  name: string,
  signal: AbortSignal,
): FeederContext {
  const origin = feederOrigin(name);
  return {
    emit: async (pending) => {
      const envelope = await request<Envelope>(baseUrl, "/api/events", {
        method: "POST",
        body: { type: pending.type, payload: pending.payload, origin },
        signal,
      });
      return revive(envelope!);
    },
    events: {
      async *read(options = {}) {
        const query = new URLSearchParams();
        if (options.fromPosition !== undefined) {
          query.set("from", String(options.fromPosition));
        }
        for (const type of options.types ?? []) query.append("types", type);

        const body = await request<{ events: Envelope[] }>(
          baseUrl,
          `/api/events?${query.toString()}`,
          { signal },
        );
        for (const event of body?.events ?? []) yield revive(event);
      },
    },
    signal,
  };
}

// JSON has no Date. Without this an envelope read over HTTP would carry a string
// where the in-process one carries a `timestamp`, and the contract would be
// transport-dependent after all.
function revive(event: Envelope): Envelope {
  return { ...event, timestamp: new Date(event.timestamp) };
}

async function loadFeederOrExplain(path: string) {
  try {
    return await loadFeeder(path);
  } catch (err) {
    if (err instanceof FeederLoadError) throw new CliError(err.message);
    throw err;
  }
}
