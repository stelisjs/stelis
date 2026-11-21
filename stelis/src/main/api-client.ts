import type { CentralApi, ResolvedApi } from "../core/config/definitions/api.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import { ApiEventStore } from "../adapters/api-client/event-store.js";
import { ApiClient } from "../adapters/api-client/client.js";
import { ApiRunLogs } from "../adapters/api-client/run-log-store.js";
import { ApiSignals } from "../adapters/api-client/signals.js";
import type { Stores } from "./stores.js";

export function openCentral({ url, app }: CentralApi, warn: (message: string) => void): Stores {
  const token = process.env.STELIS_APP_TOKEN;
  if (!token) {
    throw new ConfigError(
      `\`api: central(...)\` reads the app token from STELIS_APP_TOKEN, which is not set.`,
    );
  }
  return openApiClient(centralAppUrl({ url, app }), token, warn);
}

export function centralAppUrl({ url, app }: Pick<CentralApi, "url" | "app">): string {
  return `${trimSlash(url)}/apps/${encodeURIComponent(app)}`;
}

export function openLocalApi(
  { port }: Extract<ResolvedApi, { kind: "local" }>,
  warn: (message: string) => void,
): Stores {
  const token = process.env.STELIS_TOKEN;
  if (!token) {
    throw new ConfigError(
      "A machine under `api: local(...)` reaches the API process at STELIS_API_URL with the token " +
        "in STELIS_TOKEN, which is not set. Start both with the same STELIS_TOKEN.",
    );
  }
  const url = process.env.STELIS_API_URL || `http://localhost:${port}`;
  return openApiClient(`${trimSlash(url)}/api`, token, warn);
}

function openApiClient(url: string, token: string, warn: (message: string) => void): Stores {
  const client = new ApiClient({ url, token }, warn);
  return {
    store: new ApiEventStore(client),
    runLogs: new ApiRunLogs(client),
    openSignals: (warnSignals) => new ApiSignals(client, { warn: warnSignals }),
    seed: async () => {},
  };
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
