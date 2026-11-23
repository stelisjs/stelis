import { ApiClient } from "../adapters/api-client/client.js";
import { ApiEventStore } from "../adapters/api-client/event-store.js";
import { ApiRunLogs } from "../adapters/api-client/run-log-store.js";
import {
  functionRoutes,
  type ServeRequest,
} from "../adapters/http/web/function-routes.js";
import { centralAppUrl } from "../core/config/definitions/api.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import { resolveConfig } from "../core/config/services/config.js";
import { assertFunctionGroup } from "../core/config/services/manifest.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import { FunctionGroup } from "../core/runs/services/function-group.js";
import { withStelisEntries } from "./registries.js";

export type { ServeRequest } from "../adapters/http/web/function-routes.js";

export interface ServeGroupOptions {
  timeLimitMs: number;
  pollMs?: number;
}

export function serveGroup(
  config: unknown,
  group: string,
  options: ServeGroupOptions,
): (token: string) => ServeRequest {
  const loaded = resolveConfig(config, "config.ts");
  const { api, groups } = loaded.config;
  if (api.kind !== "central") {
    throw new ConfigError(
      "A group served on its own reaches its log through the central API, so the config needs `api: central(...)`.",
    );
  }
  const members = assertFunctionGroup(groups, group);
  const { events, commands, queries } = withStelisEntries(loaded);
  return (token) => {
    const client = new ApiClient({ url: centralAppUrl(api), token });
    const functions = new FunctionGroup({
      log: new EventLog({
        store: new ApiEventStore(client),
        registry: events,
        commands,
      }),
      group: members,
      queries,
      runLogs: new ApiRunLogs(client),
      ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
      warn,
    });
    return functionRoutes({
      functions,
      token,
      timeLimitMs: options.timeLimitMs,
    });
  };
}

function warn(message: string): void {
  console.warn(message);
}
