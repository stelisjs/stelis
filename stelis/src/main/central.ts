import type { CentralApi } from "../core/config/definitions/api.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import { CentralEventStore } from "../adapters/central/event-store.js";
import { CentralHttp } from "../adapters/central/http.js";
import { CentralRunLogs } from "../adapters/central/run-log-store.js";
import { CentralSignals } from "../adapters/central/signals.js";
import type { Stores } from "./stores.js";

export function openCentral({ url, app }: CentralApi, warn: (message: string) => void): Stores {
  const token = process.env.STELIS_APP_TOKEN;
  if (!token) {
    throw new ConfigError(
      `\`api: central(...)\` reads the app token from STELIS_APP_TOKEN, which is not set.`,
    );
  }
  const http = new CentralHttp({ url, app, token }, warn);
  return {
    store: new CentralEventStore(http),
    runLogs: new CentralRunLogs(http),
    openSignals: (warnSignals) => new CentralSignals(http, { warn: warnSignals }),
    seed: async () => {},
  };
}
