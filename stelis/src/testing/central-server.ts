import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { EventKind } from "../core/eventsourcing/definitions/event.js";
import { ConcurrencyError } from "../core/eventsourcing/errors/event-errors.js";
import type { AppendToStream } from "../core/eventsourcing/ports/event-log-store.js";
import { MemorySignals } from "./memory-signals.js";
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
  dropStreams(): void;
  close(): Promise<void>;
}

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function startCentralServer(
  options: CentralServerOptions = {},
): Promise<CentralServer> {
  const app = options.app ?? "test-app";
  const token = options.token ?? "test-token";
  const store = options.store ?? new MemoryStore();
  const runLogs = new Map<string, string[]>();
  const signals = new MemorySignals();
  const streams = new Set<ServerResponse>();

  const stream = (res: ServerResponse, open: (send: (data: unknown) => void) => () => void) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.flushHeaders();
    streams.add(res);
    const stop = open((data) => {
      if (!res.destroyed) {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      }
    });
    res.on("close", () => {
      streams.delete(res);
      stop();
    });
  };

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<unknown> => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      throw new HttpError(401, "The app token is missing or wrong.");
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    const [, apps, name, ...path] = url.pathname.split("/").map(decodeURIComponent);
    if (apps !== "apps" || name !== app) {
      throw new HttpError(404, `No app at ${url.pathname}.`);
    }
    const params = url.searchParams;
    const [resource, target] = path;
    const at = `${req.method} ${resource === "store" ? `store/${target}` : resource}`;
    switch (at) {
      case "POST store/append": {
        const batch = (await readJson(req)) as AppendToStream;
        try {
          return await store.append(batch);
        } catch (err) {
          if (err instanceof ConcurrencyError) {
            const { streamId, expectedVersion, actualVersion } = err;
            res.statusCode = 409;
            return { streamId, expectedVersion, actualVersion };
          }
          throw new HttpError(400, (err as Error).message);
        }
      }
      case "GET store/events": {
        const limit = Number(params.get("limit") ?? 500);
        const list = (key: string) => (params.has(key) ? params.getAll(key) : undefined);
        const rows = [];
        for await (const row of store.read({
          fromPosition: Number(params.get("from") ?? 0),
          kinds: list("kinds") as EventKind[] | undefined,
          types: list("types"),
          streamId: params.get("streamId") ?? undefined,
          correlationId: params.get("correlationId") ?? undefined,
        })) {
          if (rows.length === limit) {
            break;
          }
          rows.push(row);
        }
        return rows;
      }
      case "GET store/last":
        return (await store.readLast(params.get("type") ?? "")) ?? null;
      case "GET store/head":
        return { position: await store.head() };
      case "GET store/schema-versions":
        return store.countSchemaVersions();
      case "GET store/watch":
        stream(res, (send) =>
          store.watch(() => void store.head().then((position) => send({ position }))),
        );
        return undefined;
      case "POST run-logs": {
        const { chunks } = (await readJson(req)) as { chunks: string[] };
        runLogs.set(target!, [...(runLogs.get(target!) ?? []), ...chunks]);
        return {};
      }
      case "GET run-logs":
        return { chunks: runLogs.get(target!) ?? [] };
      case "POST signals": {
        const { message } = (await readJson(req)) as { message: unknown };
        await signals.publish(target!, message);
        return {};
      }
      case "GET signals":
        stream(res, (send) => signals.subscribe(target!, send));
        return undefined;
      default:
        throw new HttpError(404, `No route for ${req.method} ${url.pathname}.`);
    }
  };

  const server = createServer((req, res) => {
    route(req, res).then(
      (body) => {
        if (!res.headersSent) {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        }
      },
      (err: unknown) => {
        res.statusCode = err instanceof HttpError ? err.status : 500;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: (err as Error).message }));
      },
    );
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

async function readJson(req: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of req) {
    text += String(chunk);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "The body is not JSON.");
  }
}
