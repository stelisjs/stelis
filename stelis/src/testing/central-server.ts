import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { bearerOf, tokenCheck } from "../adapters/http/access.js";
import { storeRoutes } from "../adapters/http/store-routes.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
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
  manifests: unknown[];
  dropStreams(): void;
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
  const manifests: unknown[] = [];
  const streams = new Set<ServerResponse>();

  const routes = express();
  routes.use((req, res, next) => {
    if (req.headers.accept === "text/event-stream") {
      streams.add(res);
      res.on("close", () => streams.delete(res));
    }
    next();
  });
  const checkToken = tokenCheck(token);
  routes.put(`/apps/${encodeURIComponent(app)}/manifest`, express.json(), (req, res) => {
    const bearer = bearerOf(req);
    if (bearer === undefined || !checkToken(bearer)) {
      res.status(401).json({ error: { code: "unauthenticated", message: "Wrong app token." } });
      return;
    }
    manifests.push(req.body);
    res.json({});
  });
  routes.use(
    `/apps/${encodeURIComponent(app)}`,
    storeRoutes({
      store,
      runLogs: {
        append: async (runId, chunks) => {
          runLogs.set(runId, [...(runLogs.get(runId) ?? []), ...chunks]);
        },
        read: async (runId) => runLogs.get(runId) ?? [],
      },
      signals,
      checkToken,
    }),
  );
  routes.use((req, res) => {
    res.status(404).json({ error: { code: "not_found", message: `No route for ${req.url}.` } });
  });

  const server = createServer(routes);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    app,
    token,
    store,
    runLogs,
    signals,
    manifests,
    dropStreams() {
      for (const res of streams) {
        res.destroy();
      }
    },
    close() {
      const closed = new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      server.closeAllConnections();
      return closed;
    },
  };
}
