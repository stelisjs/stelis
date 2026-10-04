import { afterEach, beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { ConcurrencyError, type AppendToStream } from "../../event-store/event-store.js";
import { createStelisServer } from "../../server/server.js";
import {
  SendChatMessage,
  stelisCommands,
  stelisEvents,
  TriggerAdded,
  TriggerChanged,
  TriggerRemoved,
  type SavedTrigger,
  type Trigger,
} from "../../stelisEvents.js";
import type { TaskService } from "../../tasks/task-service.js";
import { TriggerRegistry, TRIGGERS_STREAM } from "../trigger-registry.js";

const RecipeAdded = event("RecipeAdded", z.object({ title: z.string() }));
const AddRecipe = command("AddRecipe", z.object({ title: z.string() }));

class VersionedStore extends MemoryStore {
  override append(batch: AppendToStream) {
    const version = this.committed.filter((row) => row.streamId === batch.streamId).length;
    if (typeof batch.expectedVersion === "number" && batch.expectedVersion !== version) {
      return Promise.reject(new ConcurrencyError(batch.streamId!, batch.expectedVersion, version));
    }
    return super.append(batch);
  }
}

const bots = { knows: (id: string) => ["bot-a", "bot-b"].includes(id) };

const warm: Trigger = {
  on: { kind: "event", type: "RecipeAdded", where: { title: ["Soup", "Stew"] } },
  dispatch: { type: "AddRecipe", payload: { title: "Warm: {{payload.title}}" } },
};
const relay = (bot: string): Trigger => ({
  on: { kind: "event", type: "stelis.ChatMessageSent", where: { bot: "bot-a" } },
  dispatch: {
    type: SendChatMessage.name,
    payload: { bot, content: "{{payload.content}}" },
  },
});
const importing: Trigger = {
  on: { kind: "event", type: "RecipeAdded" },
  dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}" } },
};

let log: EventLog;
let registry: TriggerRegistry;
let appended: Envelope[];

beforeEach(async () => {
  log = new EventLog({
    store: new VersionedStore(),
    registry: buildEventRegistry({ ...stelisEvents, RecipeAdded }),
    commands: buildCommandRegistry({ ...stelisCommands, AddRecipe }),
  });
  appended = [];
  log.subscribe((entry) => appended.push(entry));
  registry = new TriggerRegistry({ log, bots });
  await registry.start();
});

afterEach(() => registry.stop());

const stripped = (triggers: readonly SavedTrigger[]) =>
  triggers.map(({ id: _, ...trigger }) => trigger);

test("saves and lists triggers, replaying them through all three events", async () => {
  expect(registry.list()).toEqual([]);
  expect(registry.snapshot().version).toBe(0);
  const first = await registry.save({ triggers: [warm, relay("bot-b")], version: 0 });
  expect(first.version).toBe(2);
  expect(stripped(first.triggers)).toEqual([warm, relay("bot-b")]);
  expect(first.triggers.map((trigger) => trigger.id)).toEqual([
    expect.stringMatching(/^[0-9a-f-]{36}$/),
    expect.stringMatching(/^[0-9a-f-]{36}$/),
  ]);
  expect(appended.map((entry) => [entry.type, entry.streamId, entry.origin])).toEqual([
    [TriggerAdded.name, TRIGGERS_STREAM, "api"],
    [TriggerAdded.name, TRIGGERS_STREAM, "api"],
  ]);

  const [kept, moved] = first.triggers;
  const toA = { ...moved!.dispatch, payload: { ...moved!.dispatch.payload, bot: "bot-a" } };
  const second = await registry.save({
    triggers: [{ ...moved!, dispatch: toA }],
    version: 2,
  });
  expect(second.version).toBe(4);
  expect(second.triggers.map((trigger) => trigger.id)).toEqual([moved!.id]);
  expect(appended.slice(2).map((entry) => [entry.type, entry.payload])).toEqual([
    [TriggerRemoved.name, { id: kept!.id }],
    [TriggerChanged.name, { ...moved, dispatch: toA }],
  ]);

  registry.stop();
  registry = new TriggerRegistry({ log, bots });
  await registry.start();
  expect(registry.list()).toEqual(second.triggers);
  expect(registry.snapshot().version).toBe(4);
});

test("a save that adds, changes and removes is one append that bumps the version by its size", async () => {
  const { triggers } = await registry.save({
    triggers: [warm, importing, relay("bot-a")],
    version: 0,
  });
  const [a, b, c] = triggers;
  const changed = { ...a!, on: { ...a!.on, where: { title: "Soup" } } };
  const before = appended.length;
  const result = await registry.save({ triggers: [changed, c!, importing], version: 3 });
  const batch = appended.slice(before);
  expect(batch.map((entry) => entry.type)).toEqual([
    TriggerRemoved.name,
    TriggerChanged.name,
    TriggerAdded.name,
  ]);
  // One append: the batch shares a correlation and chains its causation.
  expect(new Set(batch.map((entry) => entry.correlationId)).size).toBe(1);
  expect(batch[1]!.causationId).toBe(batch[0]!.id);
  expect(result.version).toBe(6);
  expect(result.triggers.map((trigger) => trigger.id)).toEqual([
    changed.id,
    c!.id,
    expect.not.stringMatching(new RegExp(`^(${a!.id}|${b!.id}|${c!.id})$`)),
  ]);
  expect(stripped(result.triggers)).toEqual([...stripped([changed, c!]), importing]);

  const unchanged = await registry.save({ triggers: result.triggers, version: 6 });
  expect(unchanged).toEqual(result);
  expect(appended).toHaveLength(before + 3);
});

test("moving a trigger from one bot to another is one TriggerChanged", async () => {
  const { triggers, version } = await registry.save({ triggers: [relay("bot-a")], version: 0 });
  const before = appended.length;
  const moved = await registry.save({
    triggers: [
      {
        ...triggers[0]!,
        dispatch: {
          ...triggers[0]!.dispatch,
          payload: { ...triggers[0]!.dispatch.payload, bot: "bot-b" },
        },
      },
    ],
    version,
  });
  expect(appended.slice(before).map((entry) => entry.type)).toEqual([TriggerChanged.name]);
  expect(moved.triggers[0]!.dispatch.payload["bot"]).toBe("bot-b");
  expect(moved.triggers[0]!.id).toBe(triggers[0]!.id);
});

test("a stale version answers 409 whether or not the list changed", async () => {
  await registry.save({ triggers: [warm], version: 0 });
  await expect(registry.save({ triggers: [warm, importing], version: 0 })).rejects.toMatchObject({
    status: 409,
    code: "triggers_conflict",
  });
  await expect(registry.save({ triggers: registry.list(), version: 0 })).rejects.toMatchObject({
    status: 409,
  });
  expect(registry.list()).toHaveLength(1);
});

test("refuses unknown ids, unknown bots, malformed triggers and unknown types with 400", async () => {
  const { triggers } = await registry.save({ triggers: [warm], version: 0 });
  const invalid = (body: unknown) =>
    expect(registry.save(body)).rejects.toMatchObject({ status: 400, code: "invalid_triggers" });
  await invalid({ triggers: [{ ...warm, id: "nope" }], version: 1 });
  await invalid({ triggers: [triggers[0], triggers[0]], version: 1 });
  await invalid({ triggers: [relay("bot-c")], version: 1 });
  await invalid({
    triggers: [{ ...relay("bot-a"), dispatch: { type: SendChatMessage.name, payload: {} } }],
    version: 1,
  });
  await invalid({
    triggers: [{ on: { kind: "task", type: "RecipeAdded" }, dispatch: importing.dispatch }],
    version: 1,
  });
  await invalid({
    triggers: [{ on: { kind: "event", type: "" }, dispatch: importing.dispatch }],
    version: 1,
  });
  await invalid({ triggers: [{ on: importing.on, dispatch: { type: "AddRecipe" } }], version: 1 });
  await expect(
    registry.save({
      triggers: [{ on: importing.on, dispatch: { type: "AddRecipe", payload: { title: 5 } } }],
      version: 1,
    }),
  ).rejects.toMatchObject({ status: 400, message: /sets "title" to a value the command refuses/ });
  await expect(
    registry.save({
      triggers: [{ on: importing.on, dispatch: { type: "AddRecipe", payload: {} } }],
      version: 1,
    }),
  ).rejects.toMatchObject({ status: 400, message: /never sets its required field "title"/ });
  await invalid({
    triggers: [{ on: { kind: "event", type: "Missing" }, dispatch: importing.dispatch }],
    version: 1,
  });
  await invalid({
    triggers: [{ on: importing.on, dispatch: { type: "Missing", payload: {} } }],
    version: 1,
  });
  await invalid({ triggers: [importing] });
  await invalid([importing]);
  expect(registry.list()).toEqual(triggers);
  expect(appended).toHaveLength(1);
});

test("GET and PUT /api/triggers read and save the list, diffing it into events", async () => {
  const server = createStelisServer({
    log,
    events: new Map(),
    triggers: registry,
    taskService: {} as TaskService,
  });
  const port = await server.listen(0);
  const request = async (method: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/triggers`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  try {
    expect(await request("GET")).toEqual({ status: 200, body: { triggers: [], version: 0 } });
    const saved = await request("PUT", { triggers: [warm, relay("bot-b")], version: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(2);
    expect(stripped(saved.body.triggers)).toEqual([warm, relay("bot-b")]);
    expect(await request("GET")).toEqual({ status: 200, body: saved.body });

    const [kept, dropped] = saved.body.triggers;
    const edited = await request("PUT", {
      triggers: [{ ...kept, on: { ...kept.on, where: undefined } }, importing],
      version: 2,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.version).toBe(5);
    expect(
      appended.slice(2).map((entry) => [entry.type, (entry.payload as { id: string }).id]),
    ).toEqual([
      [TriggerRemoved.name, dropped.id],
      [TriggerChanged.name, kept.id],
      [TriggerAdded.name, edited.body.triggers[1].id],
    ]);

    expect(await request("PUT", { triggers: [], version: 2 })).toMatchObject({
      status: 409,
      body: { error: { code: "triggers_conflict" } },
    });
    expect(await request("PUT", { triggers: [relay("ghost")], version: 5 })).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_triggers" } },
    });
  } finally {
    await server.close();
  }
});
