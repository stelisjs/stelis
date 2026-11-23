import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { bearerOf, tokenCheck } from "../adapters/http/web/access.js";
import { storeRoutes } from "../adapters/http/express/store-routes.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
import { LiveMachines } from "../core/runs/services/live-machines.js";
import { MemoryStore } from "./memory-store.js";

export interface CentralServerOptions {
  app?: string;
  token?: string;
  store?: MemoryStore;
}

export interface CentralServer {
  url: string;
  app: string;
  token: string;
  store: MemoryStore;
  runLogs: Map<string, string[]>;
  signals: MemorySignals;
  machines: LiveMachines;
  manifests: unknown[];
  requests: string[];
  dropSockets(): void;
  close(): Promise<void>;
}

export async function startCentralServer(
  options: CentralServerOptions = {},
): Promise<CentralServer> {
  const app = options.app ?? "test-app";
  const token = options.token ?? "test-token";
  const store = options.store ?? new MemoryStore();
  const runLogs = new Map<string, string[]>();
  const signals = new MemorySignals();
  const machines = new LiveMachines();
  const manifests: unknown[] = [];
  const requests: string[] = [];
  const prefix = `/apps/${encodeURIComponent(app)}`;

  const routes = express();
  routes.use((req, _res, next) => {
    requests.push(`${req.method} ${req.url}`);
    next();
  });
  const checkToken = tokenCheck(token);
  routes.put(
    `/apps/${encodeURIComponent(app)}/manifest`,
    express.json(),
    (req, res) => {
      const bearer = bearerOf(req.headers.authorization);
      if (bearer === undefined || !checkToken(bearer)) {
        res.status(401).json({
          error: { code: "unauthenticated", message: "Wrong app token." },
        });
        return;
      }
      manifests.push(req.body);
      res.json({});
    },
  );
  const served = storeRoutes({
    store,
    runLogs: {
      append: async (runId, chunks) => {
        runLogs.set(runId, [...(runLogs.get(runId) ?? []), ...chunks]);
      },
      read: async (runId) => runLogs.get(runId) ?? [],
    },
    signals,
    checkToken,
    presence: machines,
  });
  routes.use(prefix, served.router);
  routes.use((req, res) => {
    res.status(404).json({
      error: { code: "not_found", message: `No route for ${req.url}.` },
    });
  });

  const server = createServer(routes);
  server.on("upgrade", (req, socket, head) => {
    if (req.url === `${prefix}/machine`) {
      void served.upgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    app,
    token,
    store,
    runLogs,
    signals,
    machines,
    manifests,
    requests,
    dropSockets() {
      served.close();
    },
    close() {
      served.close();
      machines.close();
      const closed = new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      server.closeAllConnections();
      return closed;
    },
  };
}
