import type { UiEntry } from "../../config/services/config.js";
import { roleAccess, type UserRoles } from "./access.js";
import type { EventLog } from "./event-log.js";
import type { Envelope } from "../definitions/event.js";
import { readsEntry, type Projection } from "../definitions/projection.js";

export interface Snapshots {
  position: number;
  data: Record<string, string>;
}

interface Fold {
  state: unknown;
  reads: (entry: Envelope) => boolean;
}

export async function buildSnapshots(
  log: EventLog,
  uis: readonly Pick<UiEntry, "entrypoint" | "snapshots">[],
  reads: (entry: Envelope) => boolean = () => true,
): Promise<Snapshots> {
  const folds = new Map<Projection<any, any>, Fold>();
  for (const source of uis.flatMap((ui) => Object.values(ui.snapshots ?? {}))) {
    if (!folds.has(source)) {
      folds.set(source, { state: source.initial(), reads: readsEntry(source) });
    }
  }
  let position = 0;
  if (folds.size > 0) {
    for await (const entry of log.read({ kinds: ["event", "command"] })) {
      position = entry.position;
      if (!reads(entry)) {
        continue;
      }
      for (const [source, fold] of folds) {
        if (fold.reads(entry)) {
          fold.state = source.reduce(fold.state, entry);
        }
      }
    }
  }
  const data: Record<string, string> = {};
  for (const { entrypoint, snapshots } of uis) {
    if (snapshots !== undefined) {
      const states = Object.entries(snapshots).map(([name, source]) => [
        name,
        folds.get(source)!.state,
      ]);
      data[entrypoint] = JSON.stringify(Object.fromEntries(states));
    }
  }
  return { position, data };
}

export async function buildRoleSnapshots(
  log: EventLog,
  uis: readonly Pick<UiEntry, "entrypoint" | "snapshots">[],
  roles: UserRoles = {},
): Promise<Map<string, Snapshots>> {
  const byRole = new Map<string, Snapshots>();
  for (const [role, entries] of Object.entries(roles)) {
    byRole.set(
      role,
      await buildSnapshots(log, uis, roleAccess(role, entries).reads),
    );
  }
  return byRole;
}
