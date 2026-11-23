import { z } from "zod";
import {
  EVENT_KINDS,
  type EventKind,
} from "../../../core/eventsourcing/definitions/event.js";
import { ConcurrencyError } from "../../../core/eventsourcing/errors/event-errors.js";
import type {
  EventLogStore,
  SchemaVersionCount,
  StoredEventRow,
} from "../../../core/eventsourcing/ports/event-log-store.js";
import type { MigrationReport } from "../../../core/eventsourcing/services/migration.js";
import type {
  RunLogEntry,
  RunLogReads,
  RunLogSink,
} from "../../../core/runs/ports/run-log.js";
import type { Signals } from "../../../core/runs/ports/signals.js";
import { bearerOf } from "./access.js";
import { HttpError } from "./errors.js";
import { parseBody } from "./parse.js";
import {
  json,
  readJson,
  type ApiRoute,
  type BodyLimit,
  type RouteCall,
} from "./web-routes.js";

const BODY_LIMIT: BodyLimit = { bytes: 16 << 20, shown: "16mb" };
const DEFAULT_PAGE = 500;

export interface ServedStore extends EventLogStore {
  watch(wake: () => void): () => void;
  countSchemaVersions(): Promise<SchemaVersionCount[]>;
  count?(): Promise<number>;
}

export interface StoreApiOptions {
  store: ServedStore;
  runLogs: RunLogSink & RunLogReads;
  signals: Signals;
  checkToken(token: string): boolean | Promise<boolean>;
  migrate?(dryRun: boolean): Promise<MigrationReport>;
  importRows?(rows: readonly StoredEventRow[]): Promise<void>;
  importRunLogs?(entries: readonly RunLogEntry[]): Promise<void>;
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

const migrateBody = z.object({ dryRun: z.boolean().optional() });

const importBody = z.object({
  rows: z.array(
    z.object({
      globalPosition: z.number().int().positive(),
      streamId: z.string(),
      version: z.number().int().nullable(),
      kind: z.enum(EVENT_KINDS),
      type: z.string(),
      payload: z.unknown(),
      metadata: z.unknown(),
      createdAt: z.iso.datetime(),
      schemaVersion: z.number().int().nullable().optional(),
    }),
  ),
});

const runLogImportBody = z.object({
  entries: z.array(
    z.object({
      id: z.string(),
      runId: z.string(),
      chunk: z.string(),
      recordedAt: z.iso.datetime(),
    }),
  ),
});

export function storeApiRoutes(options: StoreApiOptions): ApiRoute[] {
  const { store, runLogs, signals, migrate, importRows, importRunLogs } =
    options;
  const route = (
    method: ApiRoute["method"],
    path: string,
    handle: (call: RouteCall) => Promise<Response>,
  ): ApiRoute => ({
    method,
    path,
    async handle(call) {
      const token = bearerOf(call.request.headers.get("authorization"));
      if (token === undefined || !(await options.checkToken(token))) {
        throw new HttpError(
          401,
          "unauthenticated",
          "The token is missing or wrong.",
        );
      }
      return handle(call);
    },
  });

  return [
    route("POST", "/store/append", async ({ request }) => {
      const batch = parseBody(
        appendBody,
        await readJson(request, BODY_LIMIT),
        "{ streamId?, expectedVersion?, events }",
      );
      try {
        return json(await store.append(batch));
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
    }),
    route("GET", "/store/events", async ({ url }) => {
      const params = url.searchParams;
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
      return json(rows);
    }),
    route("GET", "/store/last", async ({ url }) =>
      json((await store.readLast(url.searchParams.get("type") ?? "")) ?? null),
    ),
    route("GET", "/store/head", async () =>
      json({ position: await store.head() }),
    ),
    ...(store.count === undefined
      ? []
      : [
          route("GET", "/store/count", async () =>
            json({ count: await store.count!() }),
          ),
        ]),
    ...(importRows === undefined
      ? []
      : [
          route("POST", "/store/import", async ({ request }) => {
            const { rows } = parseBody(
              importBody,
              await readJson(request, BODY_LIMIT),
              "{ rows }",
            );
            await importRows(
              rows.map((row) => ({
                ...row,
                createdAt: new Date(row.createdAt),
              })),
            );
            return json({});
          }),
        ]),
    ...(runLogs.entries === undefined
      ? []
      : [
          route("GET", "/run-logs", async ({ url }) =>
            json(
              await runLogs.entries!({
                after: url.searchParams.get("after") ?? "0",
              }),
            ),
          ),
        ]),
    ...(importRunLogs === undefined
      ? []
      : [
          route("POST", "/run-logs", async ({ request }) => {
            const { entries } = parseBody(
              runLogImportBody,
              await readJson(request, BODY_LIMIT),
              "{ entries }",
            );
            await importRunLogs(
              entries.map((entry) => ({
                ...entry,
                recordedAt: new Date(entry.recordedAt),
              })),
            );
            return json({});
          }),
        ]),
    route("GET", "/store/schema-versions", async () =>
      json(await store.countSchemaVersions()),
    ),
    route("POST", "/run-logs/:runId", async ({ request, params }) => {
      const { chunks } = parseBody(
        chunksBody,
        await readJson(request, BODY_LIMIT),
        "{ chunks }",
      );
      await runLogs.append(params["runId"]!, chunks);
      return json({});
    }),
    route("GET", "/run-logs/:runId", async ({ params }) =>
      json({ chunks: await runLogs.read(params["runId"]!) }),
    ),
    ...(migrate === undefined
      ? []
      : [
          route("POST", "/store/migrate", async ({ request }) => {
            const { dryRun } = parseBody(
              migrateBody,
              (await readJson(request, BODY_LIMIT)) ?? {},
              "{ dryRun? }",
            );
            return json(await migrate(dryRun ?? false));
          }),
        ]),
    route("POST", "/signals/:channel", async ({ request, params }) => {
      const { message } = parseBody(
        signalBody,
        await readJson(request, BODY_LIMIT),
        "{ message }",
      );
      await signals.publish(params["channel"]!, message);
      return json({});
    }),
  ];
}
