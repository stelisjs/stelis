import type { UiEntry } from "../config/config.js";
import type { EventLog } from "./event-log.js";
import type { Envelope } from "./event.js";
import { readsEntry, type Projection } from "./projection.js";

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
      for (const [source, fold] of folds) {
        if (fold.reads(entry)) {
          fold.state = source.reduce(fold.state, entry);
        }
      }
      position = entry.position;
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
