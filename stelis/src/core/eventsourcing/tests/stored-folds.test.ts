import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { decodeValue, encodeValue } from "../../../shared/stored-value.js";
import { projection } from "../definitions/projection.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../definitions/event.js";
import type {
  ProjectionStates,
  StoredProjection,
} from "../ports/projection-states.js";
import { EventLog } from "../services/event-log.js";
import { storedFolds } from "../services/stored-folds.js";

const Added = event("Added", z.object({ item: z.string() }));

class TextStates implements ProjectionStates {
  readonly rows = new Map<string, string>();

  async load(key: string): Promise<StoredProjection | undefined> {
    const text = this.rows.get(key);
    return text === undefined
      ? undefined
      : (decodeValue(text) as StoredProjection);
  }

  async save(key: string, stored: StoredProjection): Promise<void> {
    this.rows.set(key, encodeValue(stored));
  }
}

function setup() {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Added }),
  });
  const reduced: string[] = [];
  const items = projection([Added], {
    initial: () => new Set<string>(),
    reduce: (set, e) => {
      const { item } = e.payload as { item: string };
      reduced.push(item);
      return set.add(item);
    },
  });
  const add = async (item: string): Promise<Envelope> =>
    (await log.append(Added.create({ item }), { origin: "test" }))[0]!;
  return { log, items, reduced, add, states: new TextStates() };
}

test("after a wake, a projection starts from its kept state and reduces only newer events", async () => {
  const { log, items, reduced, add, states } = setup();
  await add("a");
  await add("b");
  expect([...(await storedFolds(log, states).getState(items))]).toEqual([
    "a",
    "b",
  ]);

  await add("c");
  const woken = storedFolds(log, states);
  const state = await woken.getState(items);

  expect([...state]).toEqual(["a", "b", "c"]);
  expect(reduced).toEqual(["a", "b", "c"]);
});

test("a kept state keeps its Maps and Dates, and getState binds the getters", async () => {
  const { log, add, states } = setup();
  const seen = projection([Added], {
    initial: () => ({ at: new Map<string, Date>() }),
    reduce: (state, e) => {
      state.at.set((e.payload as { item: string }).item, e.timestamp);
      return state;
    },
    seenAt: (state) => (item: string) => state.at.get(item),
  });
  const added = await add("a");
  await storedFolds(log, states).getState(seen);

  const { seenAt } = await storedFolds(log, states).getState(seen);

  expect(seenAt("a")).toEqual(added.timestamp);
});

test("a projection whose code changed folds from position 0", async () => {
  const { log, items, add, states } = setup();
  await add("a");
  await storedFolds(log, states).getState(items);
  const counted = projection([Added], {
    initial: () => 0,
    reduce: (count) => count + 1,
  });

  await add("b");

  expect(await storedFolds(log, states).getState(counted)).toBe(2);
  expect(states.rows.size).toBe(2);
});

test("a read until a position before the kept one folds from position 0 and keeps nothing", async () => {
  const { log, items, add, states } = setup();
  const first = await add("a");
  await add("b");
  const folds = storedFolds(log, states);
  await folds.getState(items);

  expect([...(await folds.getState(items, { until: first }))]).toEqual(["a"]);
  const third = await add("c");
  expect([...(await folds.getState(items, { until: third }))]).toEqual([
    "a",
    "b",
    "c",
  ]);
  expect([...(await storedFolds(log, states).getState(items))]).toEqual([
    "a",
    "b",
    "c",
  ]);
});

test("a scope keeps its own state, folded over the entries it reads", async () => {
  const { log, items, add, states } = setup();
  await add("a");
  const last = await add("b");
  const folds = storedFolds(log, states);
  const onlyA = {
    name: "role:a",
    reads: (entry: Envelope) =>
      (entry.payload as { item: string }).item === "a",
  };

  expect([
    ...((await folds.stateAt(items, last.position, onlyA)) as Set<string>),
  ]).toEqual(["a"]);
  expect([
    ...((await folds.stateAt(items, last.position)) as Set<string>),
  ]).toEqual(["a", "b"]);
});

test("a caller that changes the returned state does not change the kept one", async () => {
  const { log, items, add, states } = setup();
  await add("a");
  const folds = storedFolds(log, states);
  (await folds.getState(items)).add("changed");

  expect([...(await folds.getState(items))]).toEqual(["a"]);
});

test("a read of one stream folds that stream from its first event and keeps no state", async () => {
  const { log, items, states } = setup();
  const addTo = (streamId: string, item: string) =>
    log.append(Added.create({ item }), { origin: "test", streamId });
  await addTo("list-1", "a");
  await addTo("list-2", "b");
  const second = (await addTo("list-1", "c"))[0]!;
  await addTo("list-1", "d");
  const { getState } = storedFolds(log, states);

  expect([...(await getState(items, { streamId: "list-1" }))]).toEqual([
    "a",
    "c",
    "d",
  ]);
  expect([
    ...(await getState(items, { streamId: "list-1", until: second })),
  ]).toEqual(["a", "c"]);
  expect(states.rows.size).toBe(0);
  expect([...(await getState(items))]).toEqual(["a", "b", "c", "d"]);
});
