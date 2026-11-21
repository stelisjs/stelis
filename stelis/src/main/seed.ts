import type { StelisConfig } from "../core/config/services/config.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import type { EventStore } from "../adapters/postgres/event-store.js";
import type { EventRegistry } from "../core/eventsourcing/definitions/event.js";

export async function seedProject(options: {
  store: EventStore;
  events: EventRegistry;
  seedData: NonNullable<StelisConfig["seedData"]>;
}): Promise<void> {
  await options.store.seedIfEmpty(async (store) => {
    const log = new EventLog({ store, registry: options.events });
    for (const { streamId, ...event } of options.seedData) {
      await log.append(event, { origin: "seedData", streamId });
    }
  });
}
