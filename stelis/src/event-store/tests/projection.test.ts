import { expect, test } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event } from "../event.js";
import { EventLog } from "../event-log.js";
import { createLogFold } from "../fold.js";
import { projection } from "../projection.js";
import { testFold } from "../../testing/index.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";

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
  return { fold: createLogFold(log), noted };
}

test("a projection folds only its own types, from a fresh state each time", async () => {
  const { fold } = await seed();
  expect(await fold(items)).toEqual(["a", "b"]);
  expect(await fold(items)).toEqual(["a", "b"]);
});

test("a projection folded until an event stops there, whatever its type", async () => {
  const { fold, noted } = await seed();
  expect(await fold(items, { until: noted })).toEqual(["a"]);
});

test("a test fold reads a projection the way the log does", async () => {
  const { fold, noted } = await seed();
  const events = [
    { ...noted, position: 1, type: "Added", payload: { item: "a" } },
    { ...noted, position: 2 },
    { ...noted, position: 3, type: "Added", payload: { item: "b" } },
  ];
  expect(await testFold(events)(items, { until: events[1]! })).toEqual(
    await fold(items, { until: noted }),
  );
});
