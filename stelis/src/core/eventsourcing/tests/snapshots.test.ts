import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildCommandRegistry, command } from "../definitions/command.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { eventUnion } from "../definitions/event-union.js";
import { projection } from "../definitions/projection.js";
import { buildSnapshots } from "../services/snapshots.js";
import { MemoryStore } from "../../../testing/memory-store.js";

const Added = event("Added", z.object({ item: z.string() }));
const Noted = event("Noted", z.object({ text: z.string() }));
const Add = command("Add", z.object({ item: z.string() }));

function newLog() {
  return new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Added, Noted }),
    commands: buildCommandRegistry({ Add }),
  });
}

const seen = (reduced: string[]) =>
  projection([Added], {
    initial: () => [] as string[],
    reduce: (list, entry: Envelope) => {
      reduced.push(entry.type);
      return [...list, (entry.payload as { item: string }).item];
    },
  });

const asked = projection(eventUnion(Add, Noted), {
  initial: () => [] as string[],
  reduce: (list, entry, envelope) => [
    ...list,
    `${envelope.kind}:${entry.type}`,
  ],
});

test("each UI gets the states it named, each folded over its own types and kinds", async () => {
  const log = newLog();
  await log.append(Add.create({ item: "a" }), { origin: "test" });
  await log.append(Added.create({ item: "a" }), { origin: "test" });
  await log.append(Noted.create({ text: "n" }), { origin: "test" });
  const items = seen([]);

  const snapshots = await buildSnapshots(log, [
    { entrypoint: "./ui/one", snapshots: { items } },
    { entrypoint: "./ui/two", snapshots: { asked, also: items } },
    { entrypoint: "./ui/plain" },
  ]);

  expect(snapshots.position).toBe(3);
  expect(Object.keys(snapshots.data)).toEqual(["./ui/one", "./ui/two"]);
  expect(JSON.parse(snapshots.data["./ui/one"]!)).toEqual({ items: ["a"] });
  expect(JSON.parse(snapshots.data["./ui/two"]!)).toEqual({
    asked: ["command:Add", "event:Noted"],
    also: ["a"],
  });
});

test("a projection two UIs share is folded once", async () => {
  const log = newLog();
  await log.append(Added.create({ item: "a" }), { origin: "test" });
  const reduced: string[] = [];
  const items = seen(reduced);

  await buildSnapshots(log, [
    { entrypoint: "./ui/one", snapshots: { items } },
    { entrypoint: "./ui/two", snapshots: { items } },
  ]);

  expect(reduced).toEqual(["Added"]);
});

test("an empty log gives each UI its initial states at position 0", async () => {
  const snapshots = await buildSnapshots(newLog(), [
    { entrypoint: "./ui/one", snapshots: { items: seen([]) } },
  ]);

  expect(snapshots).toEqual({
    position: 0,
    data: { "./ui/one": '{"items":[]}' },
  });
});

test("an entry the reader may not read is not folded, but the position passes it", async () => {
  const log = newLog();
  await log.append(Added.create({ item: "a" }), { origin: "test" });
  await log.append(Added.create({ item: "hidden" }), { origin: "test" });
  const items = seen([]);

  const snapshots = await buildSnapshots(
    log,
    [{ entrypoint: "./ui", snapshots: { items } }],
    (entry) => (entry.payload as { item: string }).item !== "hidden",
  );

  expect(snapshots.position).toBe(2);
  expect(JSON.parse(snapshots.data["./ui"]!)).toEqual({ items: ["a"] });
});
