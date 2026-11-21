import { fileURLToPath } from "node:url";
import { type StelisConfig } from "../../core/config/services/config.js";
import { loadConfig } from "../../adapters/fs/load-config.js";
import { Pool } from "pg";
import { afterAll, afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { EventStore } from "../../adapters/postgres/event-store.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry, event } from "../../core/eventsourcing/definitions/event.js";
import { DynamicBotCreated, stelisEvents } from "../../core/system/events/stelis-events.js";
import { DynamicBotRegistry } from "../../core/bots/services/dynamic-bot-registry.js";
import { defineDynamicBotTemplate } from "../../core/bots/definitions/dynamic-bot.js";
import { seedProject } from "../seed.js";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
});
const Greeting = event("Greeting", z.object({ text: z.string() }));
const events = buildEventRegistry({ ...stelisEvents, Greeting });
const template = defineDynamicBotTemplate({
  name: "helper",
  configurable: {},
  newSession: "echo hello",
});
let schema: string;
let store: EventStore;
let counter = 0;
beforeEach(async () => {
  schema = `test_init_${process.pid}_${counter++}`;
  store = new EventStore(pool, { schema });
  await store.ensureSchema();
});
afterEach(async () => {
  await pool.query(`drop schema "${schema}" cascade`);
});
afterAll(async () => {
  await pool.end();
});

const run = (seedData: NonNullable<StelisConfig["seedData"]>) =>
  seedProject({ store, events, seedData });
const read = () => Array.fromAsync(store.read());
const seed = [
  Greeting.create({ text: "Welcome" }),
  {
    ...DynamicBotCreated.create({ id: "helper", name: "Helper", template: "helper", config: {} }),
    streamId: "dynamic-bot:helper",
  },
];

test("initializes once, replays the bot, and preserves edits across subsequent starts", async () => {
  await run(seed);
  expect((await read()).map((row) => row.type)).toEqual([Greeting.name, DynamicBotCreated.name]);
  const log = new EventLog({ store, registry: events });
  const registry = new DynamicBotRegistry({ log, bots: [], templates: [template] });
  await registry.start();
  try {
    expect(registry.get("helper")?.name).toBe("Helper");
    await registry.update(
      "helper",
      { ...registry.instance("helper"), name: "Edited" },
      async (pending, options) => (await log.append(pending, { origin: "test", ...options }))[0]!,
    );
    await run(seed);
    expect(registry.instance("helper")).toMatchObject({ name: "Edited", version: 2 });
    expect(await read()).toHaveLength(3);
  } finally {
    registry.stop();
  }
});

test("rolls back the list on an invalid payload and retries on the next start", async () => {
  await expect(run([...seed, { type: Greeting.name, payload: { text: 123 } }])).rejects.toThrow(
    'Invalid payload for event "Greeting"',
  );
  expect(await read()).toEqual([]);
  await run(seed);
  expect(await read()).toHaveLength(2);
});

test("serializes concurrent initialization attempts", async () => {
  await Promise.all([run(seed), run(seed)]);
  expect(await read()).toHaveLength(2);
});

test("skips any nonempty log, including a log containing only commands", async () => {
  await store.append({
    events: [{ kind: "command", type: "Existing", payload: {}, metadata: {} }],
  });
  await run(seed);
  expect(await read()).toHaveLength(1);
});

test("unknown event types roll back earlier events", async () => {
  await expect(run([...seed, { type: "Unknown", payload: {} }])).rejects.toThrow(
    'Unknown event type: "Unknown"',
  );
  expect(await read()).toEqual([]);
});

test("the cookbook initial events record Guesteau using its registered Claude template", async () => {
  const { config, events: projectEvents } = await loadConfig(
    fileURLToPath(new URL("../../../../templates/cookbook", import.meta.url)),
  );
  await seedProject({
    store,
    events: new Map([...events, ...projectEvents]),
    seedData: config.seedData,
  });
  const rows = await read();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    streamId: "dynamic-bot:cookbook",
    version: 1,
    type: DynamicBotCreated.name,
    payload: {
      id: "cookbook",
      name: "Guesteau",
      template: "claude",
      avatar: "orbit",
      config: { model: "claude-sonnet-5" },
    },
    metadata: { origin: "seedData" },
  });
  expect((rows[0]!.payload as { newSessionPrompt: string }).newSessionPrompt).toContain(
    "expectedRevision",
  );
  expect(config.bots).toEqual([]);
  expect(Object.keys(config.processManagers ?? {})).toEqual([
    "discord.listenForMessages",
    "discord.fetchMissedMessages",
    "discord.forwardMessages",
    "discord.sendReplies",
  ]);
});
