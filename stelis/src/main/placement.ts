import type { ResolvedStelisConfig } from "../core/config/services/config.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import type {
  HandlerDef,
  QueryHandlerDef,
} from "../core/runs/definitions/reaction.js";

export interface PlacementOptions {
  groups?: readonly string[];
  api?: boolean;
}

export interface Placement {
  api: boolean;
  groups: readonly string[];
  split: boolean;
  runsHandler(def: HandlerDef | QueryHandlerDef): boolean;
  runsProcessManager(name: string): boolean;
  runsReadModel(name: string): boolean;
}

export function placeProcess(
  config: Pick<ResolvedStelisConfig, "groups">,
  options: PlacementOptions,
): Placement {
  const known = Object.keys(config.groups);
  const everything = options.groups === undefined && options.api === undefined;
  const api = everything || options.api === true;
  const groups = everything ? known : [...new Set(options.groups ?? [])];
  for (const group of groups) {
    if (!known.includes(group)) {
      throw new ConfigError(
        known.length === 0
          ? `The config names no group, so \`stelis start\` takes no group; "${group}" is not one.`
          : `Group "${group}" is not in \`groups\`. The groups are: ${known.join(", ")}.`,
      );
    }
  }
  const runs = <T>(members: (group: string) => readonly T[]) => {
    const here = new Set(groups.flatMap(members));
    const grouped = new Set(known.flatMap(members));
    return (member: T): boolean =>
      grouped.has(member) ? here.has(member) : api;
  };
  return {
    api,
    groups,
    split: !api || groups.length < known.length,
    runsHandler: runs((group) => config.groups[group]!.handlers),
    runsProcessManager: runs((group) =>
      Object.keys(config.groups[group]!.processManagers),
    ),
    runsReadModel: runs((group) =>
      Object.keys(config.groups[group]!.readModels),
    ),
  };
}
