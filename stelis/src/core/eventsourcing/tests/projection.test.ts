import { expect, expectTypeOf, test } from "vite-plus/test";
import { z } from "zod";
import { buildCommandRegistry, command } from "../definitions/command.js";
import { buildEventRegistry, event, uiEvent } from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { eventUnion } from "../definitions/event-union.js";
import { createLogGetState } from "../services/get-state.js";
import { projection } from "../definitions/projection.js";
import { testGetState } from "../../../testing/index.js";
import { MemoryStore } from "../../../testing/memory-store.js";

const Added = event("Added", z.object({ item: z.string() }));
const Noted = event("Noted", z.object({ text: z.string() }));

const items = projection([Added], {
  initial: () => [] as string[],
  reduce: (list, e) => {
    list.push((e.payload as { item: string }).item);
    return list;
  },
});

async function seed() {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Added, Noted }),
  });
  const append = async (pending: { type: string; payload: unknown }) =>
    (await log.append(pending, { origin: "test" }))[0]!;
  await append(Added.create({ item: "a" }));
  const noted = await append(Noted.create({ text: "between" }));
  await append(Added.create({ item: "b" }));
  return { getState: createLogGetState(log), noted };
}

test("a projection reads only its own types, from a fresh state each time", async () => {
  const { getState } = await seed();
  expect(await getState(items)).toEqual(["a", "b"]);
  expect(await getState(items)).toEqual(["a", "b"]);
});

test("a projection read until an event stops there, whatever its type", async () => {
  const { getState, noted } = await seed();
  expect(await getState(items, { until: noted })).toEqual(["a"]);
});

test("a test getState reads a projection the way the log does", async () => {
  const { getState, noted } = await seed();
  const events = [
    { ...noted, position: 1, type: "Added", payload: { item: "a" } },
    { ...noted, position: 2 },
    { ...noted, position: 3, type: "Added", payload: { item: "b" } },
  ];
  expect(await testGetState(events)(items, { until: events[1]! })).toEqual(
    await getState(items, { until: noted }),
  );
});

test("a projection over an event union reduces parsed events of its own types beside their envelopes", async () => {
  const { getState } = await seed();
  const Item = eventUnion(Added);
  const parsed = projection(Item, {
    initial: () => [] as unknown[],
    reduce: (list, e, envelope) => {
      expectTypeOf(e).toEqualTypeOf<{
        type: "Added";
        payload: { item: string };
      }>();
      expect(envelope).toMatchObject({
        type: "Added",
        timestamp: expect.any(Date),
      });
      list.push(e);
      return list;
    },
  });
  expect(await getState(parsed)).toEqual([
    { type: "Added", payload: { item: "a" } },
    { type: "Added", payload: { item: "b" } },
  ]);
});

test("a projection over a union with UI events reads only the log's types", () => {
  const Selected = uiEvent("Selected", z.object({ item: z.string() }));
  const parsed = projection(eventUnion(Added, Selected), {
    initial: () => 0,
    reduce: (count) => count + 1,
  });
  expect(parsed.types).toEqual([Added]);
});

test("a projection over a union with a command folds the command beside the events", async () => {
  const Add = command("Add", z.object({ item: z.string() }));
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Added, Noted }),
    commands: buildCommandRegistry({ Add }),
  });
  await log.append(Add.create({ item: "a" }), { origin: "test" });
  await log.append(Added.create({ item: "a" }), { origin: "test" });
  await log.append(Noted.create({ text: "skipped" }), { origin: "test" });
  const asked = projection(eventUnion(Add, Added), {
    initial: () => [] as string[],
    reduce: (list, e, envelope) => [...list, `${envelope.kind}:${e.type}`],
  });

  expect(asked.types).toEqual([Add, Added]);
  expect(await createLogGetState(log)(asked)).toEqual([
    "command:Add",
    "event:Added",
  ]);
  const entries = [];
  for await (const entry of log.read({ kinds: ["event", "command"] })) {
    entries.push(entry);
  }
  expect(await testGetState(entries)(asked)).toEqual([
    "command:Add",
    "event:Added",
  ]);
});
