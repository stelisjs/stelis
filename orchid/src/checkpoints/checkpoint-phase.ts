// The points in a task's life a checkpoint is taken at, and which half of one is
// being addressed. Both are path segments before they are anything else, and the
// `orchid.CodeCheckpointed` schema is built from them — so they live apart from
// the store that reads and writes the files, which the browser cannot load.

export const CHECKPOINT_PHASES = ["claim", "success", "fail"] as const;

export type CheckpointPhase = (typeof CHECKPOINT_PHASES)[number];

export function isCheckpointPhase(value: string): value is CheckpointPhase {
  return (CHECKPOINT_PHASES as readonly string[]).includes(value);
}

export type CheckpointSide = "before" | "after";

export function isCheckpointSide(value: string): value is CheckpointSide {
  return value === "before" || value === "after";
}
