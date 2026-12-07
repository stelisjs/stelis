import { expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { createLogGetState } from "../services/get-state.js";
import { projection, type Projection } from "../definitions/projection.js";
import { MemoryStore } from "../../../testing/memory-store.js";

const Added = event("Added", z.object({ item: z.string() }));

function setup() {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Added }),
  });
  const reduced: string[] = [];
  const items = projection([Added], {
    initial: () => [] as string[],
    reduce: (list, e) => {
      const { item } = e.payload as { item: string };
      reduced.push(item);
      list.push(item);
      return list;
    },
  });
  const add = async (item: string): Promise<Envelope> =>
    (await log.append(Added.create({ item }), { origin: "test" }))[0]!;
  return { log, items, reduced, add };
}

test("a cached projection reduces only the events appended since its last read", async () => {
  const { log, items, reduced, add } = setup();
  const getState = createLogGetState(log, [items]);
  await add("a");
  await add("b");
  expect(await getState(items)).toEqual(["a", "b"]);
  await add("c");
  expect(await getState(items)).toEqual(["a", "b", "c"]);
  expect(await getState(items)).toEqual(["a", "b", "c"]);
  expect(reduced).toEqual(["a", "b", "c"]);
  expect(await getState(items)).toEqual(await createLogGetState(log)(items));
});

test("a caller that changes the returned state does not change the next read", async () => {
  const { log, items, add } = setup();
  const getState = createLogGetState(log, [items]);
  await add("a");
  (await getState(items)).push("changed");
  expect(await getState(items)).toEqual(["a"]);
});

test("reads started together apply each event once", async () => {
  const { log, items, reduced, add } = setup();
  const getState = createLogGetState(log, [items]);
  await add("a");
  await getState(items);
  await add("b");
  await add("c");
  const reads = await Promise.all([
    getState(items),
    getState(items),
    getState(items),
  ]);
  expect(reads).toEqual([
    ["a", "b", "c"],
    ["a", "b", "c"],
    ["a", "b", "c"],
  ]);
  expect(reduced).toEqual(["a", "b", "c"]);
});

test("a read until an event folds from the first event and leaves the kept state alone", async () => {
  const { log, items, reduced, add } = setup();
  const getState = createLogGetState(log, [items]);
  const first = await add("a");
  await add("b");
  expect(await getState(items)).toEqual(["a", "b"]);
  expect(await getState(items, { until: first })).toEqual(["a"]);
  await add("c");
  reduced.length = 0;
  expect(await getState(items)).toEqual(["a", "b", "c"]);
  expect(reduced).toEqual(["c"]);
});

test("after reduce throws, the next read folds from the first event", async () => {
  const { log, add } = setup();
  let failOn: string | undefined;
  const items: Projection<string[]> = projection([Added], {
    initial: () => [] as string[],
    reduce: (list, e) => {
      const { item } = e.payload as { item: string };
      list.push(item);
      if (item === failOn) {
        throw new Error(`cannot reduce ${item}`);
      }
      return list;
    },
  });
  const getState = createLogGetState(log, [items]);
  await add("a");
  expect(await getState(items)).toEqual(["a"]);
  await add("b");
  failOn = "b";
  await expect(getState(items)).rejects.toThrow("cannot reduce b");
  failOn = undefined;
  expect(await getState(items)).toEqual(["a", "b"]);
});

test("a read waiting on the log does not keep the state a failed reduce left behind", async () => {
  const { log, add } = setup();
  let failOnce: string | undefined;
  const items: Projection<string[]> = projection([Added], {
    initial: () => [] as string[],
    reduce: (list, e) => {
      const { item } = e.payload as { item: string };
      list.push(item);
      if (item === failOnce) {
        failOnce = undefined;
        throw new Error(`cannot reduce ${item}`);
      }
      return list;
    },
  });
  const getState = createLogGetState(log, [items]);
  await add("a");
  await getState(items);
  await add("b");
  failOnce = "b";
  const [failed, read] = await Promise.allSettled([
    getState(items),
    getState(items),
  ]);
  expect(failed.status).toBe("rejected");
  expect(read).toEqual({ status: "fulfilled", value: ["a", "b"] });
  expect(await getState(items)).toEqual(["a", "b"]);
});

test("a projection that is not cached folds from the first event on every read", async () => {
  const { log, items, reduced, add } = setup();
  const getState = createLogGetState(log);
  await add("a");
  await getState(items);
  await add("b");
  expect(await getState(items)).toEqual(["a", "b"]);
  expect(reduced).toEqual(["a", "a", "b"]);
});

test("a read of one stream reduces only that stream's events, cached or not", async () => {
  const { log, items } = setup();
  const addTo = (streamId: string, item: string) =>
    log.append(Added.create({ item }), { origin: "test", streamId });
  await addTo("list-1", "a");
  await addTo("list-2", "b");
  const second = (await addTo("list-1", "c"))[0]!;
  await addTo("list-1", "d");

  for (const getState of [
    createLogGetState(log),
    createLogGetState(log, [items]),
  ]) {
    expect(await getState(items, { streamId: "list-1" })).toEqual([
      "a",
      "c",
      "d",
    ]);
    expect(await getState(items, { streamId: "list-2" })).toEqual(["b"]);
    expect(await getState(items, { streamId: "list-3" })).toEqual([]);
    expect(
      await getState(items, { streamId: "list-1", until: second }),
    ).toEqual(["a", "c"]);
    expect(await getState(items)).toEqual(["a", "b", "c", "d"]);
  }
});
