import type { ResolvedStelisConfig } from "../core/config/services/config.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import type { HandlerDef, QueryHandlerDef } from "../core/runs/definitions/reaction.js";

export interface PlacementOptions {
  groups?: readonly string[];
  api?: boolean;
}

export interface Placement {
  api: boolean;
  groups: readonly string[];
  split: boolean;
  runsHere(def: HandlerDef | QueryHandlerDef): boolean;
}

export function placeProcess(
  config: Pick<ResolvedStelisConfig, "handlerGroups">,
  options: PlacementOptions,
): Placement {
  const known = Object.keys(config.handlerGroups);
  const everything = options.groups === undefined && options.api === undefined;
  const api = everything || options.api === true;
  const groups = everything ? known : [...new Set(options.groups ?? [])];
  for (const group of groups) {
    if (!known.includes(group)) {
      throw new ConfigError(
        known.length === 0
          ? `The config lists its handlers in one list, so \`stelis start\` takes no group; "${group}" is not one.`
          : `Group "${group}" is not in \`handlers\`. The groups are: ${known.join(", ")}.`,
      );
    }
  }
  const here = new Set(groups.flatMap((group) => config.handlerGroups[group]!));
  const grouped = new Set(Object.values(config.handlerGroups).flat());
  return {
    api,
    groups,
    split: !api || groups.length < known.length,
    runsHere: (def) => (grouped.has(def) ? here.has(def) : api),
  };
}
