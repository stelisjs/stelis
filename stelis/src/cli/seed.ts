import type { StelisConfig } from "../config/config.js";
import { EventLog } from "../event-store/event-log.js";
import type { EventStore } from "../event-store/event-store.js";
import type { EventRegistry } from "../event-store/event.js";
import type { SecretManager } from "../event-store/secret-ref.js";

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
