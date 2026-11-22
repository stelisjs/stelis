import express, {
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from "express";
import { z } from "zod";
import {
  EVENT_KINDS,
  type EventKind,
} from "../../core/eventsourcing/definitions/event.js";
import { ConcurrencyError } from "../../core/eventsourcing/errors/event-errors.js";
import type {
  EventLogStore,
  SchemaVersionCount,
  StoredEventRow,
} from "../../core/eventsourcing/ports/event-log-store.js";
import type { RunLogReads, RunLogSink } from "../../core/runs/ports/run-log.js";
import type { Signals } from "../../core/runs/ports/signals.js";
import type { MachinePresence } from "../../core/runs/ports/machine-link.js";
import { LiveMachines } from "../../core/runs/services/live-machines.js";
import { reason } from "../../shared/reason.js";
import { bearerOf } from "./access.js";
import { asHttpError, HttpError, sendError } from "./errors.js";
import { parseBody } from "./parse.js";
import { machineSockets, type MachineSockets } from "./machine-sockets.js";

const BODY_LIMIT = "16mb";
const DEFAULT_PAGE = 500;

export interface ServedStore extends EventLogStore {
  watch(wake: () => void): () => void;
  countSchemaVersions(): Promise<SchemaVersionCount[]>;
}

export interface StoreRoutesOptions {
  store: ServedStore;
  runLogs: RunLogSink & RunLogReads;
  signals: Signals;
  checkToken(token: string): boolean | Promise<boolean>;
  presence?: MachinePresence;
  idleMs?: number;
  warn?: (message: string) => void;
}

export interface StoreRoutes extends MachineSockets {
  router: Router;
}

const appendBody = z.object({
  streamId: z.string().optional(),
  expectedVersion: z.union([z.number().int(), z.literal("any")]).optional(),
  events: z.array(
    z.object({
      kind: z.enum(EVENT_KINDS).optional(),
      type: z.string(),
      payload: z.unknown(),
      metadata: z.unknown(),
      schemaVersion: z.number().int().optional(),
    }),
  ),
});

const chunksBody = z.object({ chunks: z.array(z.string()) });

const signalBody = z.object({ message: z.unknown() });

/**
 * Serves a project's log, run logs and signals over HTTP, and each machine's WebSocket through
 * `upgrade`, each behind `Authorization: Bearer <token>`.
 */
export function storeRoutes(options: StoreRoutesOptions): StoreRoutes {
  const { store, runLogs, signals } = options;
  const warn = options.warn ?? (() => {});
  const router = express.Router();

  router.use(
    ["/store", "/run-logs", "/signals"],
    async (req: Request, _res: Response, next: NextFunction) => {
      const token = bearerOf(req);
      if (token === undefined || !(await options.checkToken(token))) {
        throw new HttpError(
          401,
          "unauthenticated",
          "The token is missing or wrong.",
        );
      }
      next();
    },
    express.json({ limit: BODY_LIMIT }),
  );

  router.post("/store/append", async (req, res) => {
    const batch = parseBody(
      appendBody,
      req.body,
      "{ streamId?, expectedVersion?, events }",
    );
    try {
      res.json(await store.append(batch));
    } catch (err) {
      if (err instanceof ConcurrencyError) {
        const { streamId, expectedVersion, actualVersion } = err;
        throw new HttpError(409, "conflict", err.message, {
          streamId,
          expectedVersion,
          actualVersion,
        });
      }
      if (err instanceof TypeError) {
        throw new HttpError(400, "invalid_append", err.message);
      }
      throw err;
    }
  });

  router.get("/store/events", async (req, res) => {
    const params = searchParams(req);
    const limit = Number(params.get("limit") ?? DEFAULT_PAGE);
    const list = (key: string) =>
      params.has(key) ? params.getAll(key) : undefined;
    const rows: StoredEventRow[] = [];
    for await (const row of store.read({
      fromPosition: Number(params.get("from") ?? 0),
      kinds: list("kinds") as EventKind[] | undefined,
      types: list("types"),
      streamId: params.get("streamId") ?? undefined,
      correlationId: params.get("correlationId") ?? undefined,
      batchSize: limit,
    })) {
      if (rows.length === limit) {
        break;
      }
      rows.push(row);
    }
    res.json(rows);
  });

  router.get("/store/last", async (req, res) => {
    res.json(
      (await store.readLast(searchParams(req).get("type") ?? "")) ?? null,
    );
  });

  router.get("/store/head", async (_req, res) => {
    res.json({ position: await store.head() });
  });

  router.get("/store/schema-versions", async (_req, res) => {
    res.json(await store.countSchemaVersions());
  });

  router.post("/run-logs/:runId", async (req, res) => {
    const { chunks } = parseBody(chunksBody, req.body, "{ chunks }");
    await runLogs.append(req.params.runId as string, chunks);
    res.json({});
  });

  router.get("/run-logs/:runId", async (req, res) => {
    res.json({ chunks: await runLogs.read(req.params.runId as string) });
  });

  router.post("/signals/:channel", async (req, res) => {
    const { message } = parseBody(signalBody, req.body, "{ message }");
    await signals.publish(req.params.channel as string, message);
    res.json({});
  });

  router.use(
    ["/store", "/run-logs", "/signals"],
    (err: unknown, req: Request, res: Response, next: NextFunction) => {
      void next;
      const httpError = asHttpError(err);
      if (httpError.status >= 500) {
        warn(`${req.method} ${req.originalUrl} failed: ${reason(err)}`);
      }
      sendError(res, httpError);
    },
  );

  const owned = new LiveMachines();
  const sockets = machineSockets({
    watch: (wake) => store.watch(wake),
    signals,
    presence: options.presence ?? owned,
    checkToken: options.checkToken,
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
    warn,
  });
  return {
    router,
    upgrade: sockets.upgrade,
    close() {
      sockets.close();
      owned.close();
    },
  };
}

function searchParams(req: Request): URLSearchParams {
  return new URL(req.originalUrl, "http://localhost").searchParams;
}
