import { AsyncLocalStorage } from "node:async_hooks";
import {
  apiWorker,
  type ApiWorker,
} from "../../adapters/cloudflare/api-worker.js";
import {
  logObject,
  type LogObject,
} from "../../adapters/cloudflare/log-object.js";
import {
  worker,
  WORKER_TIME_LIMIT_MS,
  type Worker,
} from "../../adapters/cloudflare/worker.js";
import { ObjectSqlite } from "../../adapters/sqlite/object-sqlite.js";
import type { StelisConfig } from "../../core/config/services/config.js";
import { provideAsyncContext } from "../../core/eventsourcing/services/send-scope.js";
import { checkApi } from "../../main/api.js";
import { serveGroup } from "../../main/function-group.js";

export type { Worker, WorkerEnv } from "../../adapters/cloudflare/worker.js";
export type {
  ApiEnv,
  ApiWorker,
} from "../../adapters/cloudflare/api-worker.js";
export type {
  LogObject,
  ObjectEnv,
} from "../../adapters/cloudflare/log-object.js";

/**
 * The Worker that runs one group of the config for the central API. Its log is
 * on the central API, reached with the Worker secret `STELIS_APP_TOKEN`.
 */
export function runGroup(config: StelisConfig, group: string): Worker {
  return worker(
    serveGroup(config, group, { timeLimitMs: WORKER_TIME_LIMIT_MS }),
  );
}

/** The Durable Object class that holds the app's log, and the Worker that passes `/api` to it. */
export interface RunningApi {
  Log: LogObject;
  worker: ApiWorker;
}

/**
 * `stelis start --api <groups>` for Cloudflare: one Durable Object holds the
 * log, serves `/api` and runs `groups` with the handlers and process managers
 * in no group. The token is the Worker secret `STELIS_TOKEN`.
 *
 * Limits:
 * - A handler gets 30 seconds of CPU time per request; waiting on the network
 *   does not count. `limits.cpu_ms` in `wrangler.toml` raises it to 5 minutes.
 * - A process manager instance that is awaiting when the object sleeps is
 *   marked abandoned on the next start.
 * - The object's database holds 10 GB.
 * - The live stream serves no snapshot; a page folds the log from position 0.
 */
export function runApi(
  config: StelisConfig,
  groups: readonly string[],
): RunningApi {
  provideAsyncContext(new AsyncLocalStorage());
  const api = checkApi(config, groups);
  const Log = logObject(({ storage, ...host }) =>
    api.open({ driver: new ObjectSqlite(storage), ...host }),
  );
  return { Log, worker: apiWorker(api.firstUi) };
}
