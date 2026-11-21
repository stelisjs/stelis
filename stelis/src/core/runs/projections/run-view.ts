import type { RunStatus } from "./run-fold.js";

export interface RunView {
  runId: string;
  runType: string;
  status: RunStatus;
  tags: Record<string, unknown>;
}
