import { AsyncLocalStorage } from "node:async_hooks";
import {
  apiWorker,
  type ApiWorker,
} from "../../adapters/cloudflare/api-worker.js";
import {
  logObject,
  type LogObject,
} from "../../adapters/cloudflare/log-object.js";
import { R2FileBucket } from "../../adapters/cloudflare/r2-bucket.js";
import { ObjectSqlite } from "../../adapters/sqlite/object-sqlite.js";
import type { StelisConfig } from "../../core/config/services/config.js";
import { provideAsyncContext } from "../../core/eventsourcing/services/send-scope.js";
import { checkApi } from "../../main/api.js";

export type {
  ApiEnv,
  ApiWorker,
} from "../../adapters/cloudflare/api-worker.js";
export type {
  LogObject,
  ObjectEnv,
} from "../../adapters/cloudflare/log-object.js";

/** The Durable Object class that holds the app's log, and the Worker that passes `/api` to it. */
export interface RunningApi {
  Log: LogObject;
  worker: ApiWorker;
}

/**
 * `stelis start --api <groups>` for Cloudflare: one Durable Object holds the
 * log, serves `/api` and runs `groups` with the handlers and process managers
 * in no group. The token is the Worker secret `STELIS_TOKEN`, and the R2
 * bucket bound as `FILES` keeps attachments and run logs.
 *
 * Limits:
 * - A handler gets 30 seconds of CPU time per request; waiting on the network
 *   does not count. `limits.cpu_ms` in `wrangler.toml` raises it to 5 minutes.
 * - A process manager instance that is awaiting when the object sleeps starts
 *   over on the next start, so its body must send the same commands in the
 *   same order on every call up to each await.
 * - The object keeps each projection's state between sleeps, so a state holds
 *   only JSON values, Maps, Sets, Dates and bigints. The state is found by
 *   the projection's types and source text, so projections that differ only
 *   in the values their functions close over share one state.
 * - The object's database holds 10 GB.
 */
export function runApi(
  config: StelisConfig,
  groups: readonly string[],
): RunningApi {
  provideAsyncContext(new AsyncLocalStorage());
  const api = checkApi(config, groups);
  const Log = logObject(({ storage, files, ...host }) => {
    if (files === undefined) {
      throw new Error("The Worker has no R2 bucket bound as FILES.");
    }
    return api.open({
      driver: new ObjectSqlite(storage),
      bucket: new R2FileBucket(files),
      ...host,
    });
  });
  return { Log, worker: apiWorker(api.firstUi) };
}
