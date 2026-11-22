import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildEventRegistry, event } from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { queryEvents } from "../services/event-query.js";

const Tick = event("Tick", z.object({ n: z.number(), label: z.string() }));

test("filters by causation, stream, origin and payload fields, keeping the last matches", async () => {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Tick }),
  });
  const [first] = await log.append(Tick.create({ n: 1, label: "a" }), {
    origin: "x",
  });
  await log.append(Tick.create({ n: 2, label: "a" }), {
    origin: "y",
    causationId: first!.id,
  });
  await log.append(Tick.create({ n: 3, label: "a" }), {
    origin: "y",
    causationId: first!.id,
  });
  await log.append(Tick.create({ n: 4, label: "b" }), {
    origin: "y",
    streamId: "other",
  });

  const n = (events: { payload: unknown }[]) =>
    events.map((e) => (e.payload as { n: number }).n);
  expect(n(await queryEvents(log, { causationId: first!.id }))).toEqual([2, 3]);
  expect(n(await queryEvents(log, { streamId: "other" }))).toEqual([4]);
  expect(n(await queryEvents(log, { origin: "y", limit: 2 }))).toEqual([3, 4]);
  expect(
    n(await queryEvents(log, { payload: { label: "a" }, from: 1 })),
  ).toEqual([2, 3]);
});
