import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { SqliteEventStore } from "../../../adapters/sqlite/event-store.js";
import { openLogFile } from "../../../adapters/sqlite/log-file.js";
import { SqliteRunLogStore } from "../../../adapters/sqlite/run-log-store.js";
import { channelHandlers } from "../../../core/bots/handlers/chat-handlers.js";
import { local } from "../../../core/config/definitions/api.js";
import { command } from "../../../core/eventsourcing/definitions/command.js";
import { event } from "../../../core/eventsourcing/definitions/event.js";
import type { StoredEventRow } from "../../../core/eventsourcing/ports/event-log-store.js";
import { defineHandler } from "../../../core/runs/definitions/reaction.js";
import { executeCliCommandHandler } from "../../../core/runs/handlers/execute-cli-command.js";
import { reopenRunHandler } from "../../../core/runs/handlers/reopen-run.js";
import type { RunLogEntry } from "../../../core/runs/ports/run-log.js";
import { MemoryBucket } from "../../../core/runs/services/memory-bucket.js";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../../../core/sessions/handlers/session-handlers.js";
import { checkApi, type OpenedApi } from "../../../main/api.js";
import { copyLog } from "../copy-log.js";
import { migrate } from "../migrate.js";

const TOKEN = "secret";

const Build = command("Build", z.object({ tile: z.string() }));
const Built = event("Built", z.object({ tile: z.string() }));
const Glazed = event(
  "Glazed",
  z.object({ tile: z.string(), finish: z.string() }),
  {
    version: 2,
    upcast: { 1: (payload) => ({ ...(payload as object), finish: "matte" }) },
  },
);

const config = {
  api: local(),
  events: { Built, Glazed },
  commands: { Build },
  groups: {
    server: {
      handlers: [
        defineHandler({
          trigger: Build,
          handler: async ({ payload }, { emit }) => {
            await emit(Built.create(payload));
          },
        }),
      ],
    },
    machine: {
      handlers: [
        ...channelHandlers,
        executeCliCommandHandler,
        runAgentSessionHandler,
        reopenRunHandler,
        readSessionTitleHandler,
      ],
    },
  },
};

let dir: string;
let server: Server;
let url: string;
let api: OpenedApi;
const token = process.env.STELIS_TOKEN;
const apiUrl = process.env.STELIS_API_URL;

function row(
  globalPosition: number,
  kind: "event" | "command",
  type: string,
): StoredEventRow {
  const id = `0193a1b2-0000-7000-8000-00000000000${globalPosition}`;
  return {
    globalPosition,
    streamId: "$all",
    version: null,
    kind,
    type,
    payload: { tile: "terrazzo" },
    metadata: {
      id,
      origin: "test",
      correlationId: id,
      timestamp: "2026-01-02T03:04:05.000Z",
    },
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    schemaVersion: null,
  };
}

const source = [row(1, "command", "Build"), row(4, "event", "Built")];

const chunk: RunLogEntry = {
  id: "7",
  runId: "run-1",
  chunk: "hello",
  recordedAt: new Date("2026-01-02T03:04:06.000Z"),
};

function restore(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function seeded(
  rows: readonly StoredEventRow[],
  entries: readonly RunLogEntry[] = [],
): string {
  const file = join(dir, "from.db");
  const driver = openLogFile(file);
  const store = new SqliteEventStore(driver);
  store.ensureSchema();
  store.writeRows(rows);
  const runLogs = new SqliteRunLogStore(driver);
  runLogs.ensureSchema();
  runLogs.writeRows(entries);
  driver.close();
  return file;
}

beforeEach(async () => {
  process.env.STELIS_TOKEN = TOKEN;
  dir = await mkdtemp(join(tmpdir(), "stelis-copy-api-"));
  const driver = openLogFile(join(dir, "object.db"));
  api = await checkApi(config, ["server"]).open({
    driver,
    bucket: new MemoryBucket(),
    setAlarm: () => {},
    token: TOKEN,
  });
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const response = await api.fetch(
      new Request(`http://127.0.0.1${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        ...(req.method === "GET" ? {} : { body: Buffer.concat(chunks) }),
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  restore("STELIS_TOKEN", token);
  restore("STELIS_API_URL", apiUrl);
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

test("copies a log into an API and back out, keeping positions, ids, timestamps and run logs, and runs no handler for what it copied", async () => {
  const from = seeded(source, [chunk]);

  expect(await copyLog(from, url, dir)).toEqual({ entries: 2, runLogs: 1 });
  const to = join(dir, "to.db");
  expect(await copyLog(url, to, dir)).toEqual({ entries: 2, runLogs: 1 });

  const copied = openLogFile(to);
  try {
    expect(await Array.fromAsync(new SqliteEventStore(copied).read())).toEqual(
      source,
    );
    expect(
      (await new SqliteRunLogStore(copied).entries({ after: "0" })).entries,
    ).toEqual([chunk]);
  } finally {
    copied.close();
  }
  await expect(copyLog(from, url, dir)).rejects.toThrow(
    `${url} already holds a log. Copy into an empty one.`,
  );
});

test("stelis migrate with STELIS_API_URL asks the API, which rewrites its own log", async () => {
  await copyLog(
    seeded([{ ...row(1, "event", "Glazed"), schemaVersion: 1 }]),
    url,
    dir,
  );
  process.env.STELIS_API_URL = url;

  const planned = await migrate(dir, { dryRun: true });
  const report = await migrate(dir);

  expect(planned).toMatchObject({
    steps: [{ type: "Glazed", from: 1, to: 2, count: 1 }],
    copied: 0,
  });
  expect(report).toMatchObject({ copied: 1, archive: expect.any(String) });
  const to = join(dir, "to.db");
  await copyLog(url, to, dir);
  const copied = openLogFile(to);
  try {
    expect(
      await Array.fromAsync(new SqliteEventStore(copied).read()),
    ).toMatchObject([
      { payload: { tile: "terrazzo", finish: "matte" }, schemaVersion: 2 },
    ]);
  } finally {
    copied.close();
  }
});
