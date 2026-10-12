import type { StelisConfig } from "../core/config/config.js";
import { EventLog } from "../core/events/event-log.js";
import type { EventStore } from "../adapters/postgres/event-store.js";
import type { EventRegistry } from "../core/events/event.js";
import type { SecretManager } from "../core/events/secret-ref.js";

export async function seedProject(options: {
  store: EventStore;
  events: EventRegistry;
  seedData: NonNullable<StelisConfig["seedData"]>;
  secrets?: SecretManager;
}): Promise<void> {
  await options.store.seedIfEmpty(async (store) => {
    const log = new EventLog({ store, registry: options.events, secrets: options.secrets });
    for (const { streamId, ...event } of options.seedData) {
      await log.append(event, { origin: "seedData", streamId });
    }
  });
}
