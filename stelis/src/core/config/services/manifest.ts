import type {
  CommandRegistry,
  QueryRegistry,
} from "../../eventsourcing/definitions/command.js";
import type { EventRegistry } from "../../eventsourcing/definitions/event.js";
import { isChatCommand } from "../../bots/handlers/chat-handlers.js";
import {
  isQueryHandler,
  processManagerTriggers,
  STARTS_RUNS,
} from "../../runs/definitions/reaction.js";
import {
  inspectInputSchema,
  type JsonSchema,
} from "../../runs/services/schema-inspection.js";
import type { CentralApi } from "../definitions/api.js";
import { ConfigError } from "../errors/config-errors.js";
import type { ResolvedGroup, ResolvedStelisConfig } from "./config.js";

export type ManifestTrigger = { event: string } | { cron: string };

export interface Manifest {
  function: { group: string; url: string };
  commands: Record<string, { schema: JsonSchema; group?: string }>;
  queries: Record<string, { schema: JsonSchema; group?: string }>;
  events: Record<string, { schema: JsonSchema; version: number }>;
  processManagers: Record<
    string,
    { group?: string; triggers: ManifestTrigger[] }
  >;
  roles: Record<string, string[]>;
  origins: string[];
}

export interface ManifestSource {
  config: Pick<ResolvedStelisConfig, "groups" | "processManagers" | "roles"> & {
    api: CentralApi;
  };
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
}

export function buildManifest(
  source: ManifestSource,
  group: string,
  url: string,
): Manifest {
  const { config } = source;
  assertFunctionGroup(config.groups, group);
  const handledIn = new Map<string, string>();
  const managedIn = new Map<string, string>();
  for (const [name, { handlers, processManagers }] of Object.entries(
    config.groups,
  )) {
    for (const def of handlers) {
      handledIn.set(def.trigger.name, name);
    }
    for (const manager of Object.keys(processManagers)) {
      managedIn.set(manager, name);
    }
  }
  const placed = <T extends object>(
    name: string,
    groups: Map<string, string>,
    entry: T,
  ) => {
    const placedIn = groups.get(name);
    return placedIn === undefined ? entry : { ...entry, group: placedIn };
  };
  return {
    function: { group, url },
    commands: Object.fromEntries(
      [...source.commands.values()].map((def) => [
        def.name,
        placed(def.name, handledIn, {
          schema: inspectInputSchema(def.schema).schema,
        }),
      ]),
    ),
    queries: Object.fromEntries(
      [...source.queries.values()].map((def) => [
        def.name,
        placed(def.name, handledIn, {
          schema: inspectInputSchema(def.schema).schema,
        }),
      ]),
    ),
    events: Object.fromEntries(
      [...source.events.values()].map((def) => [
        def.name,
        { schema: inspectInputSchema(def.schema).schema, version: def.version },
      ]),
    ),
    processManagers: Object.fromEntries(
      Object.entries(config.processManagers).map(([name, def]) => [
        name,
        placed(name, managedIn, {
          triggers: processManagerTriggers(def).map(
            (trigger): ManifestTrigger =>
              trigger.kind === "cron"
                ? { cron: trigger.expression }
                : { event: trigger.name },
          ),
        }),
      ]),
    ),
    roles: Object.fromEntries(
      Object.entries(config.roles ?? {}).map(([role, entries]) => [
        role,
        entries.map((entry) => entry.name),
      ]),
    ),
    origins: [...(config.api.origins ?? [])],
  };
}

export function assertFunctionGroup(
  groups: ResolvedStelisConfig["groups"],
  group: string,
): ResolvedGroup {
  const members = groups[group];
  if (members === undefined) {
    const known = Object.keys(groups);
    throw new ConfigError(
      known.length === 0
        ? `The config names no group, so "${group}" is not one. List handlers and process managers under \`groups\`.`
        : `Group "${group}" is not in \`groups\`. The groups are: ${known.join(", ")}.`,
    );
  }
  const refused = refusedMember(members);
  if (refused?.kind === "processManager") {
    throw new ConfigError(
      `${refused.member} in group "${group}" ${refused.why}, which needs state kept between triggers. ` +
        `A function group runs each trigger on its own, so list this process manager in a group that \`stelis start\` runs.`,
    );
  }
  if (refused !== undefined) {
    throw new ConfigError(
      `${refused.member} in group "${group}" ${refused.why}, which needs a \`stelis start\` process. ` +
        `List it in another group.`,
    );
  }
  return members;
}

export interface RefusedMember {
  kind: "processManager" | "handler";
  member: string;
  why: string;
}

export function refusedMember(
  members: ResolvedGroup,
): RefusedMember | undefined {
  for (const [name, def] of Object.entries(members.processManagers)) {
    const keeps = [
      ...(def.debounce === undefined ? [] : ["`debounce`"]),
      ...(def.concurrency.key === undefined ? [] : ["a `concurrency.key`"]),
    ];
    if (keeps.length > 0) {
      return {
        kind: "processManager",
        member: `Process manager "${name}"`,
        why: `sets ${keeps.join(" and ")}`,
      };
    }
  }
  for (const def of members.handlers) {
    if (isQueryHandler(def)) {
      continue;
    }
    const why =
      def[STARTS_RUNS] === true
        ? "starts runs"
        : isChatCommand(def.trigger.name)
          ? "hosts the bots"
          : undefined;
    if (why !== undefined) {
      return {
        kind: "handler",
        member: `Handler for "${def.trigger.name}"`,
        why,
      };
    }
  }
  return undefined;
}
