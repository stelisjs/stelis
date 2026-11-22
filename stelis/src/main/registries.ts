import type { LoadedConfig } from "../core/config/services/config.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type CommandRegistry,
  type QueryRegistry,
} from "../core/eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  type EventRegistry,
} from "../core/eventsourcing/definitions/event.js";
import {
  stelisCommands,
  stelisQueries,
} from "../core/system/commands/stelis-commands.js";
import { stelisEvents } from "../core/system/events/stelis-events.js";

export interface Registries {
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
}

export function withStelisEntries(
  loaded: Omit<LoadedConfig, "config">,
): Registries {
  return {
    events: new Map([...buildEventRegistry(stelisEvents), ...loaded.events]),
    commands: new Map([
      ...buildCommandRegistry(stelisCommands),
      ...loaded.commands,
    ]),
    queries: new Map([...buildQueryRegistry(stelisQueries), ...loaded.queries]),
  };
}
