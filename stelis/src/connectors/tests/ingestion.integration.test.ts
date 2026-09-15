import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { stelisEvents } from "../../stelisEvents.js";
import { WorkflowRouter } from "../../tasks/workflow-router.js";
import { defineWorkflow } from "../../tasks/workflow.js";
import { ConnectorIngestion } from "../ingestion.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";
const pool = new Pool({ connectionString });
const ImportedMessage = event("ConnectorTestMessage", z.object({ messageId: z.string() }));

let schema: string;
let log: EventLog;
let ingestion: ConnectorIngestion;
let counter = 0;

beforeEach(async () => {
  schema = `test_connector_${process.pid}_${counter++}`;
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, ImportedMessage }),
  });
  ingestion = new ConnectorIngestion(log);
});

afterEach(async () => {
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

describe("connector ingestion in Postgres", () => {
  test("uses the imported Event as one durable receipt", async () => {
    const importMessage = () =>
      ingestion.importOnce("team", "requests", "channel", "42", ImportedMessage, {
        messageId: "42",
      });

    expect(await Promise.all([importMessage(), importMessage()])).toEqual([true, false]);
    const events = [];
    for await (const envelope of log.read({ types: [ImportedMessage.name] })) events.push(envelope);
    expect(events).toHaveLength(1);
    expect(events[0]!.version).toBe(1);
  });

  test("keeps initialization and completed-scan checkpoints separate from receipts", async () => {
    const initialized = {
      messageId: "10",
      timestamp: "2026-01-01T00:00:10.000Z",
      includeMessage: true,
    };
    const scanned = { messageId: "20", timestamp: "2026-01-01T00:00:20.000Z" };
    await ingestion.initialize("team", "requests", "channel", initialized);
    await ingestion.importOnce("team", "requests", "channel", "15", ImportedMessage, {
      messageId: "15",
    });

    expect(await ingestion.position("team", "requests", "channel")).toEqual({
      initialized,
    });

    const resumed = new ConnectorIngestion(log);
    expect(
      await resumed.importOnce("team", "requests", "channel", "15", ImportedMessage, {
        messageId: "15",
      }),
    ).toBe(false);
    await resumed.advanceCheckpoint("team", "requests", "channel", scanned);
    expect(await resumed.position("team", "requests", "channel")).toEqual({
      initialized,
      checkpoint: scanned,
    });
  });

  test("publishes a committed import through the workflow router", async () => {
    let handled!: (messageId: string) => void;
    const result = new Promise<string>((resolve) => {
      handled = resolve;
    });
    const workflow = defineWorkflow({
      name: "connector-route",
      trigger: ImportedMessage,
      async handler(envelope) {
        handled(envelope.payload.messageId);
      },
    });
    const router = new WorkflowRouter({
      log,
      workflows: [workflow],
      executor: {
        async run() {
          throw new Error("no steps expected");
        },
      },
    });
    await router.start();

    await ingestion.importOnce("team", "requests", "channel", "9", ImportedMessage, {
      messageId: "9",
    });
    await expect(result).resolves.toBe("9");
    router.stop();
  });
});
