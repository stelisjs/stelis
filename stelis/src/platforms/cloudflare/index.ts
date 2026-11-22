import {
  worker,
  WORKER_TIME_LIMIT_MS,
  type Worker,
} from "../../adapters/cloudflare/worker.js";
import type { StelisConfig } from "../../core/config/services/config.js";
import { serveGroup } from "../../main/function-group.js";

export type { Worker, WorkerEnv } from "../../adapters/cloudflare/worker.js";

/**
 * The Worker that runs one group of the config for the central API. Its log is
 * on the central API, reached with the Worker secret `STELIS_APP_TOKEN`.
 */
export function runGroup(config: StelisConfig, group: string): Worker {
  return worker(
    serveGroup(config, group, { timeLimitMs: WORKER_TIME_LIMIT_MS }),
  );
}
