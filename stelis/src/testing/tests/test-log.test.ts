import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import { z } from "zod";
import {
  DEFAULT_STREAM,
  event,
} from "../../core/eventsourcing/definitions/event.js";
import { testLog } from "../index.js";

const Tick = event("Tick", z.object({ n: z.number() }));

describe("testLog", () => {
  test("stamps an envelope from a pending event", () => {
    const log = testLog();

    expect(log(Tick.create({ n: 1 }))).toEqual({
      id: "e-1",
      kind: "event",
      type: "Tick",
      payload: { n: 1 },
      correlationId: "e-1",
      origin: "test",
      timestamp: new Date(1000),
      position: 1,
      streamId: DEFAULT_STREAM,
    });
  });

  test("counts positions, ids and timestamps up from the first event", () => {
    const log = testLog();
    const events = [Tick.create({ n: 1 }), Tick.create({ n: 2 })].map(
      (pending) => log(pending),
    );

    expect(events.map((e) => e.position)).toEqual([1, 2]);
    expect(events.map((e) => e.id)).toEqual(["e-1", "e-2"]);
    expect(events.map((e) => e.timestamp)).toEqual([
      new Date(1000),
      new Date(2000),
    ]);
  });

  test("opens a story per event, the way an uncorrelated append does", () => {
    const log = testLog();

    for (const e of [log(Tick.create({ n: 1 })), log(Tick.create({ n: 2 }))]) {
      expect(e.correlationId).toBe(e.id);
    }
  });

  test("an override joins an event to a story already open", () => {
    const log = testLog();
    const first = log(Tick.create({ n: 1 }));
    const second = log(Tick.create({ n: 2 }), {
      correlationId: first.correlationId,
    });

    expect(second.correlationId).toBe(first.id);
  });

  test("counts each log separately", () => {
    const first = testLog();
    first(Tick.create({ n: 1 }));

    expect(testLog()(Tick.create({ n: 1 })).position).toBe(1);
  });

  test("overrides win", () => {
    const log = testLog();

    expect(
      log(Tick.create({ n: 1 }), { correlationId: "c-9", runId: "t-1" }),
    ).toMatchObject({
      correlationId: "c-9",
      runId: "t-1",
      position: 1,
    });
  });

  test("types the payload from the event definition", () => {
    const log = testLog();

    expectTypeOf(log(Tick.create({ n: 1 })).payload).toEqualTypeOf<{
      n: number;
    }>();
  });
});
