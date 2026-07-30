// The context a feeder hosted by `orchid start` runs against: emit and history
// straight against the log, in process.

import { isReservedEventName, type Envelope, type PendingEvent } from "../event-store/event.js";
import { feederOrigin, type FeederContext } from "./feeder.js";

// The subset of EventLog a feeder needs. Typing against this rather than the
// concrete class keeps the log's other capabilities out of a feeder's reach and
// lets tests supply any conforming log.
export interface FeederLog {
  append(pending: PendingEvent, options: { origin: string }): Promise<Envelope[]>;
  read(options?: { types?: string[]; fromPosition?: number }): AsyncIterable<Envelope>;
}

export function logFeederContext(
  log: FeederLog,
  name: string,
  signal: AbortSignal,
): FeederContext {
  const origin = feederOrigin(name);
  return {
    emit: async (pending) => {
      // The same refusal the HTTP emit makes, so a feeder that fakes a lifecycle
      // transition fails whether it is hosted or standalone.
      if (isReservedEventName(pending.type)) {
        throw new Error(
          `Feeder "${name}" cannot emit "${pending.type}": it is an Orchid system event.`,
        );
      }
      return (await log.append(pending, { origin }))[0]!;
    },
    events: { read: (options = {}) => log.read(options) },
    signal,
  };
}
