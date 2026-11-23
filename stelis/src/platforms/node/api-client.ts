import type { ResolvedApi } from "../../core/config/definitions/api.js";
import { ConfigError } from "../../core/config/errors/config-errors.js";
import { ApiEventStore } from "../../adapters/api-client/event-store.js";
import { ApiClient } from "../../adapters/api-client/client.js";
import { ApiRunLogs } from "../../adapters/api-client/run-log-store.js";
import { ApiSignals } from "../../adapters/api-client/signals.js";
import { MachineSocket } from "../../adapters/api-client/machine-socket.js";
import type { AnnouncedMachine } from "../../core/runs/ports/machine-link.js";
import type { Stores } from "./stores.js";

export function openApi(
  { port }: ResolvedApi,
  hello: AnnouncedMachine,
  warn: (message: string) => void,
): Stores {
  const token = process.env.STELIS_TOKEN;
  if (!token) {
    throw new ConfigError(
      "A machine reaches the API at STELIS_API_URL with the token in STELIS_TOKEN, " +
        "which is not set. Give the machine the same STELIS_TOKEN as the API.",
    );
  }
  const url = `${trimSlash(process.env.STELIS_API_URL || `http://localhost:${port}`)}/api`;
  const client = new ApiClient({ url, token });
  const socket = new MachineSocket({ url, token }, hello, { warn });
  return {
    store: new ApiEventStore(client, { socket }),
    runLogs: new ApiRunLogs(client),
    openSignals: () => new ApiSignals(client, socket),
    link: socket,
    seed: async () => {},
  };
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
