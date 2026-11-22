import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildEventRegistry, event } from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { planMigration } from "../services/migration.js";
import { projection } from "../definitions/projection.js";
import { createLogGetState } from "../services/get-state.js";
import { UnreadableLog } from "../errors/event-errors.js";
import { unreadableVersions } from "../services/upcast.js";

const Requested = z.object({ enquiryId: z.string(), size: z.number() });

const OneStep = event("VisualisationRequested", Requested, {
  version: 2,
  upcast: {
    1: ({ orderId, ...rest }) => ({ ...rest, enquiryId: orderId }),
  },
});

const TwoSteps = event("VisualisationRequested", Requested, {
  version: 3,
  upcast: {
    1: ({ orderId, ...rest }) => ({ ...rest, enquiryId: orderId }),
    2: ({ sizeCm, ...rest }) => ({ ...rest, size: sizeCm }),
  },
});

function logWith(def: typeof OneStep, store = new MemoryStore()) {
  return {
    store,
    log: new EventLog({ store, registry: buildEventRegistry({ def }) }),
  };
}

function storeRow(
  store: MemoryStore,
  payload: unknown,
  schemaVersion?: number | null,
): void {
  void store.append({
    events: [
      {
        type: "VisualisationRequested",
        payload,
        metadata: {
          id: "e",
          origin: "old",
          correlationId: "e",
          timestamp: new Date(0).toISOString(),
        },
        schemaVersion: schemaVersion ?? undefined,
      },
    ],
  });
}

const payloads = async (log: EventLog) =>
  (await Array.fromAsync(log.read())).map((envelope) => envelope.payload);

describe("reading through upcasters", () => {
  test("an event stored at v1 reaches readers at v2 through one upcaster", async () => {
    const { store, log } = logWith(OneStep);
    storeRow(store, { orderId: "317a", size: 4 }, 1);
    expect(await payloads(log)).toEqual([{ enquiryId: "317a", size: 4 }]);
  });

  test("an event stored at v1 reaches readers at v3 through a chain of two", async () => {
    const { store, log } = logWith(TwoSteps);
    storeRow(store, { orderId: "317a", sizeCm: 4 }, 1);
    storeRow(store, { enquiryId: "9b2c", sizeCm: 6 }, 2);
    expect(await payloads(log)).toEqual([
      { enquiryId: "317a", size: 4 },
      { enquiryId: "9b2c", size: 6 },
    ]);
  });

  test("a row with no schema version is read as v1", async () => {
    const { store, log } = logWith(OneStep);
    storeRow(store, { orderId: "317a", size: 4 }, null);
    expect(await payloads(log)).toEqual([{ enquiryId: "317a", size: 4 }]);
  });

  test("a projection folds the upcast payload", async () => {
    const { store, log } = logWith(OneStep);
    storeRow(store, { orderId: "317a", size: 4 }, 1);
    const ids = projection([OneStep], {
      initial: () => [] as string[],
      reduce: (list, e) =>
        OneStep.is(e) ? [...list, e.payload.enquiryId] : list,
    });
    expect(await createLogGetState(log, [])(ids)).toEqual(["317a"]);
  });

  test("readLast upcasts too", async () => {
    const { store, log } = logWith(OneStep);
    storeRow(store, { orderId: "317a", size: 4 }, 1);
    expect((await log.readLast("VisualisationRequested"))?.payload).toEqual({
      enquiryId: "317a",
      size: 4,
    });
  });

  test("an upcast payload the current schema rejects names the position", async () => {
    const { store, log } = logWith(OneStep);
    storeRow(store, { orderId: 317, size: 4 }, 1);
    await expect(payloads(log)).rejects.toThrow(
      /position 1: "VisualisationRequested" v1 upcast to v2 fails its schema/,
    );
  });
});

describe("appending", () => {
  test("records the event's schema version with the row", async () => {
    const { store, log } = logWith(TwoSteps);
    await log.append(TwoSteps.create({ enquiryId: "317a", size: 4 }), {
      origin: "test",
    });
    expect(store.committed[0]).toMatchObject({ schemaVersion: 3 });
  });

  test("an event defined without a version records v1", async () => {
    const Plain = event("Plain", z.object({}));
    const store = new MemoryStore();
    const log = new EventLog({
      store,
      registry: buildEventRegistry({ Plain }),
    });
    await log.append(Plain.create({}), { origin: "test" });
    expect(store.committed[0]).toMatchObject({ schemaVersion: 1 });
  });
});

describe("create", () => {
  test("parses against the current schema and never runs an upcaster", () => {
    let ran = false;
    const Watched = event("Watched", Requested, {
      version: 2,
      upcast: {
        1: (payload) => {
          ran = true;
          return payload;
        },
      },
    });
    expect(Watched.create({ enquiryId: "317a", size: 4 }).payload).toEqual({
      enquiryId: "317a",
      size: 4,
    });
    expect(() =>
      Watched.create({ orderId: "317a", size: 4 } as never),
    ).toThrow();
    expect(ran).toBe(false);
  });
});

describe("definitions", () => {
  test("refuse an upcaster from a version that is not older than the current one", () => {
    expect(() =>
      event("Bad", Requested, {
        version: 2,
        upcast: { 2: (payload) => payload },
      }),
    ).toThrow('Event "Bad" has an upcaster from v2');
  });

  test("refuse a version below 1", () => {
    expect(() => event("Bad", Requested, { version: 0 })).toThrow(
      "has version 0",
    );
  });
});

describe("the startup check", () => {
  const registry = buildEventRegistry({ OneStep });

  test("passes versions that are current or reach it through upcasters", () => {
    expect(
      unreadableVersions(
        [
          { type: "VisualisationRequested", schemaVersion: 1, count: 2 },
          { type: "VisualisationRequested", schemaVersion: 2, count: 5 },
          { type: "Undefined", schemaVersion: 1, count: 1 },
        ],
        registry,
      ),
    ).toEqual([]);
  });

  test("names a missing upcaster and a version above the current one", () => {
    const NoUpcaster = event("VisualisationRendered", z.object({}), {
      version: 2,
    });
    const unreadable = unreadableVersions(
      [
        { type: "VisualisationRendered", schemaVersion: 1, count: 2 },
        { type: "VisualisationRequested", schemaVersion: 3, count: 1 },
      ],
      buildEventRegistry({ OneStep, NoUpcaster }),
    );
    expect(new UnreadableLog(unreadable).message).toBe(
      [
        "The event log has events this build cannot read:",
        "  VisualisationRendered v1 (2 events): no upcaster from v1 to v2",
        "  VisualisationRequested v3 (1 event): newer than v2, the version this build defines",
        "Add the upcasters, or run `stelis migrate` with a build that still has them.",
        "Run a build that defines the newer versions.",
      ].join("\n"),
    );
  });
});

describe("planMigration", () => {
  test("counts what each type moves from and to, and what is already current", async () => {
    const { store } = logWith(OneStep);
    storeRow(store, { orderId: "a", size: 1 }, 1);
    storeRow(store, { orderId: "b", size: 2 }, null);
    storeRow(store, { enquiryId: "c", size: 3 }, 2);
    const plan = await planMigration(
      store.read(),
      buildEventRegistry({ OneStep }),
    );
    expect(plan).toEqual({
      steps: [{ type: "VisualisationRequested", from: 1, to: 2, count: 2 }],
      current: 1,
      failures: [],
    });
  });

  test("lists the positions it cannot upcast", async () => {
    const { store } = logWith(OneStep);
    storeRow(store, { orderId: "a", size: 1 }, 1);
    storeRow(store, { orderId: 2, size: 2 }, 1);
    const plan = await planMigration(
      store.read(),
      buildEventRegistry({ OneStep }),
    );
    expect(plan.failures.map((failure) => failure.position)).toEqual([2]);
  });
});
