// @vitest-environment happy-dom

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vite-plus/test";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../core/events/event.js";
import { buildCommandRegistry, command } from "../../core/events/command.js";
import { EventLog } from "../../core/events/event-log.js";
import { EventStore } from "../../adapters/postgres/event-store.js";
import { stelisEvents } from "../../core/system/stelis-events.js";
import { createStelisServer, type StelisServer } from "../../adapters/http/app.js";
import type { RunService } from "../../core/runs/run-service.js";
import { ReactionRouter } from "../../core/runs/reaction-router.js";
import { defineHandler } from "../../core/runs/reaction.js";
import { SSE_CAUGHT_UP } from "../../shared/sse.js";
import { ADD_ITEM, App, ITEM_ADDED } from "../../../test/fixtures/react-app/App.tsx";
import { FetchEventSource } from "../../../test/helpers/fetch-event-source.js";
import { click, mount, waitFor, type Mounted } from "../../../test/helpers/react.js";
import { StelisClient, StelisError } from "../client.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const ItemAdded = event(ITEM_ADDED, z.object({ name: z.string() }));
const registry = buildEventRegistry({ ...stelisEvents, ItemAdded });
const AddItem = command(ADD_ITEM, z.object({ name: z.string() }));
const commands = buildCommandRegistry({ AddItem });

const addItem = defineHandler({
  trigger: AddItem,
  handler: async (sent, { emit }) => {
    await emit(ItemAdded.create({ name: sent.payload.name }));
  },
});

let schema: string;
let log: EventLog;
let reactions: ReactionRouter;
let server: StelisServer;
let base: string;
let counter = 0;
let mounted: Mounted | undefined;
let client: StelisClient | undefined;

let restoreEventSource: () => void;

beforeAll(() => {
  restoreEventSource = FetchEventSource.install();
  const happyDom = (
    globalThis as { happyDOM?: { settings: { fetch: { disableSameOriginPolicy: boolean } } } }
  ).happyDOM;
  if (happyDom !== undefined) {
    happyDom.settings.fetch.disableSameOriginPolicy = true;
  }
});

afterAll(() => {
  restoreEventSource();
});

beforeEach(async () => {
  schema = `test_react_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry, commands });
  reactions = new ReactionRouter({
    log,
    handlers: [addItem],
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
  });
  await reactions.start();
  server = createStelisServer({
    log,
    events: registry,
    commands,
    reactions,
    runService: {} as RunService,
    heartbeatMs: 50,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  client?.close();
  client = undefined;
  await reactions.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

const added = (name: string) => log.append(ItemAdded.create({ name }), { origin: "test" });

function items(node: Mounted): string[] {
  return [...node.container.querySelectorAll('[data-testid="items"] li')].map(
    (li) => li.textContent ?? "",
  );
}

async function readFrames(response: Response, controller: AbortController): Promise<string[]> {
  const lines: string[] = [];
  const decoder = new TextDecoder();
  const reader = response.body!.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      lines.push(
        ...decoder
          .decode(value)
          .split("\n")
          .filter((line) => line !== ""),
      );
      if (lines.includes(`event: ${SSE_CAUGHT_UP}`)) {
        break;
      }
    }
  } finally {
    controller.abort();
  }
  return lines;
}

async function logged(): Promise<Envelope[]> {
  const collected: Envelope[] = [];
  for await (const envelope of log.read({ kinds: ["event", "command"] })) {
    collected.push(envelope);
  }
  return collected;
}

test("the fixture app renders history, then live events, then its own", async () => {
  await added("first");
  await added("second");

  mounted = await mount(<App url={base} />);
  expect(mounted.container.textContent).toBe("Loading…");

  await waitFor(() => items(mounted!).length === 2);
  expect(items(mounted)).toEqual(["first", "second"]);

  await added("third");
  await waitFor(() => items(mounted!).length === 3);
  expect(items(mounted)).toEqual(["first", "second", "third"]);

  await click(mounted.container.querySelector("button"));
  await waitFor(() => items(mounted!).length === 4);
  expect(items(mounted)).toEqual(["first", "second", "third", "from ui"]);

  const entries = await logged();
  const sent = entries.find((entry) => entry.type === ADD_ITEM)!;
  expect(sent).toMatchObject({ kind: "command", origin: "ui:items" });
  expect(
    entries.filter((entry) => entry.causationId === sent.id).map((entry) => entry.type),
  ).toEqual([ITEM_ADDED, "stelis.CommandHandled"]);
});

test("a command the registry rejects comes back with the server's zod issues", async () => {
  client = new StelisClient({ url: base, app: "items" });

  const rejection = await client
    .send({ kind: "command", type: ADD_ITEM, payload: { name: 42 } })
    .then(
      () => undefined,
      (err: unknown) => err,
    );

  expect(rejection).toBeInstanceOf(StelisError);
  const err = rejection as StelisError;
  expect(err.status).toBe(400);
  expect(err.code).toBe("invalid_payload");
  expect(err.details).toMatchObject([{ path: ["name"] }]);
  expect(await logged()).toHaveLength(0);
});

test("a projection mounted after catch-up still folds the whole log", async () => {
  await added("first");

  mounted = await mount(<App url={base} />);
  await waitFor(() => items(mounted!).length === 1);

  const second = await mount(<App url={base} />);
  try {
    await waitFor(() => items(second).length === 1);
    expect(items(second)).toEqual(["first"]);
  } finally {
    await second.unmount();
  }
});

test("a stream resumed with Last-Event-ID replays nothing already seen", async () => {
  await added("first");
  await added("second");

  const controller = new AbortController();
  const response = await fetch(`${base}/api/events/stream`, {
    headers: { "last-event-id": "2" },
    signal: controller.signal,
  });
  const frames = await readFrames(response, controller);

  expect(frames.filter((frame) => frame.startsWith("id:"))).toEqual([]);
  expect(frames).toContain(`event: ${SSE_CAUGHT_UP}`);
});
