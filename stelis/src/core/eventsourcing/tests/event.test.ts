import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import { z } from "zod";
import { eventUnion } from "../definitions/event-union.js";
import {
  buildEventRegistry,
  event,
  systemEvent,
  uiEvent,
  type Envelope,
} from "../definitions/event.js";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

const OrderSelected = uiEvent(
  "OrderSelected",
  z.object({ orderId: z.string() }),
);

function envelope<P>(type: string, payload: P): Envelope<P> {
  return {
    id: "1",
    kind: "event",
    type,
    payload,
    causationId: "1",
    correlationId: "1",
    origin: "test",
    timestamp: new Date(0),
    position: 0,
    streamId: "$all",
  };
}

describe("create", () => {
  test("returns a pending event with the type and validated payload", () => {
    const pending = OrderPlaced.create({ orderId: "o1", amount: 42 });
    expect(pending).toEqual({
      type: "OrderPlaced",
      payload: { orderId: "o1", amount: 42 },
    });
  });

  test("throws a ZodError on invalid payload", () => {
    expect(() =>
      // @ts-expect-error amount must be a number
      OrderPlaced.create({ orderId: "o1", amount: "nope" }),
    ).toThrow(z.ZodError);
  });
});

describe("is", () => {
  test("narrows against the matching type", () => {
    const e = envelope("OrderPlaced", { orderId: "o1", amount: 42 });
    expect(OrderPlaced.is(e)).toBe(true);
    if (OrderPlaced.is(e)) {
      expectTypeOf(e.payload).toEqualTypeOf<{
        orderId: string;
        amount: number;
      }>();
    }
  });

  test("rejects enveloped events of other types", () => {
    const e = envelope("OrderShipped", { orderId: "o1", carrier: "dhl" });
    expect(OrderPlaced.is(e)).toBe(false);
  });
});

describe("reserved namespace", () => {
  test("event() rejects the stelis.* namespace", () => {
    expect(() => event("stelis.Started", z.object({}))).toThrow(/reserved/);
  });

  test("systemEvent() bypasses the guard", () => {
    const def = systemEvent("stelis.Started", z.object({ pid: z.number() }));
    expect(def.name).toBe("stelis.Started");
    expect(def.create({ pid: 7 })).toEqual({
      type: "stelis.Started",
      payload: { pid: 7 },
    });
  });
});

describe("buildEventRegistry", () => {
  test("maps event names to their definitions", () => {
    const registry = buildEventRegistry({ OrderPlaced, OrderShipped });
    expect([...registry.keys()].sort()).toEqual([
      "OrderPlaced",
      "OrderShipped",
    ]);
    expect(registry.get("OrderPlaced")).toBe(OrderPlaced);
  });

  test("rejects duplicate event names, naming both exports", () => {
    const Dup = event("OrderPlaced", z.object({ x: z.number() }));
    expect(() => buildEventRegistry({ OrderPlaced, Dup })).toThrow(
      'Duplicate event name "OrderPlaced": exported as both "OrderPlaced" and "Dup".',
    );
  });

  test("rejects a value that is not an event definition, naming the export", () => {
    const shared = z.object({ id: z.string() });
    expect(() =>
      // @ts-expect-error a zod schema is not an EventDef
      buildEventRegistry({ OrderPlaced, shared }),
    ).toThrow(/^Export "shared" is not an event definition/);
  });

  test("rejects a definition carrying no schema to validate an append with", () => {
    const OrderRefunded = {
      name: "OrderRefunded",
      create: () => ({ type: "OrderRefunded", payload: {} }),
    };
    expect(() =>
      // @ts-expect-error a name and a create are not an EventDef
      buildEventRegistry({ OrderRefunded }),
    ).toThrow(/^Export "OrderRefunded" is not an event definition/);
  });

  test("accepts system event definitions", () => {
    const Started = systemEvent(
      "stelis.Started",
      z.object({ pid: z.number() }),
    );
    const registry = buildEventRegistry({ Started });
    expect(registry.get("stelis.Started")).toBe(Started);
  });

  test("skips UI event definitions", () => {
    const registry = buildEventRegistry({ OrderPlaced, OrderSelected });
    expect([...registry.keys()]).toEqual(["OrderPlaced"]);
  });
});

describe("uiEvent", () => {
  test("creates a typed event without an envelope kind", () => {
    expect(OrderSelected.create({ orderId: "o1" })).toEqual({
      type: "OrderSelected",
      payload: { orderId: "o1" },
    });
    expect(OrderSelected.kind).toBe("uiEvent");
    expect("is" in OrderSelected).toBe(false);
  });

  test("joins server events in an eventUnion", () => {
    const Event = eventUnion(OrderPlaced, OrderSelected);
    expect(Event.parse(OrderSelected.create({ orderId: "o1" }))).toEqual({
      type: "OrderSelected",
      payload: { orderId: "o1" },
    });
    expectTypeOf<z.infer<typeof Event>>().toEqualTypeOf<
      | { type: "OrderPlaced"; payload: { orderId: string; amount: number } }
      | { type: "OrderSelected"; payload: { orderId: string } }
    >();
  });
});

describe("type inference", () => {
  test("payload types infer through create", () => {
    const pending = OrderPlaced.create({ orderId: "o1", amount: 42 });
    expectTypeOf(pending.payload).toEqualTypeOf<{
      orderId: string;
      amount: number;
    }>();
  });
});

describe("eventUnion", () => {
  const OrderEvent = eventUnion(OrderPlaced, OrderShipped);

  test("parses any member and drops envelope fields", () => {
    expect(
      OrderEvent.parse(
        envelope("OrderShipped", { orderId: "o1", carrier: "ups" }),
      ),
    ).toEqual({
      type: "OrderShipped",
      payload: { orderId: "o1", carrier: "ups" },
    });
  });

  test("rejects unknown types and invalid payloads", () => {
    expect(
      OrderEvent.safeParse(envelope("OrderCancelled", { orderId: "o1" }))
        .success,
    ).toBe(false);
    expect(
      OrderEvent.safeParse(envelope("OrderPlaced", { orderId: "o1" })).success,
    ).toBe(false);
  });

  test("infers a union discriminated by type", () => {
    expectTypeOf<z.infer<typeof OrderEvent>>().toEqualTypeOf<
      | { type: "OrderPlaced"; payload: { orderId: string; amount: number } }
      | { type: "OrderShipped"; payload: { orderId: string; carrier: string } }
    >();
  });

  test("accepts what create returns", () => {
    expectTypeOf(OrderPlaced.create).returns.toExtend<
      z.infer<typeof OrderEvent>
    >();
  });

  test("composes with another union, keeping every event it was built from", () => {
    const PageEvent = eventUnion(OrderEvent, OrderSelected);
    expect(
      PageEvent.parse(
        envelope("OrderShipped", { orderId: "o1", carrier: "ups" }),
      ),
    ).toEqual({
      type: "OrderShipped",
      payload: { orderId: "o1", carrier: "ups" },
    });
    expect(PageEvent.parse(OrderSelected.create({ orderId: "o1" }))).toEqual({
      type: "OrderSelected",
      payload: { orderId: "o1" },
    });
    expect(
      PageEvent.safeParse(envelope("OrderCancelled", { orderId: "o1" }))
        .success,
    ).toBe(false);
    expect(PageEvent.events).toEqual([
      OrderPlaced,
      OrderShipped,
      OrderSelected,
    ]);
    expectTypeOf<z.infer<typeof PageEvent>>().toEqualTypeOf<
      | { type: "OrderPlaced"; payload: { orderId: string; amount: number } }
      | { type: "OrderShipped"; payload: { orderId: string; carrier: string } }
      | { type: "OrderSelected"; payload: { orderId: string } }
    >();
  });
});

describe("the events entry point", () => {
  test("package.json exports the events barrel", async () => {
    const manifest = fileURLToPath(
      new URL("../../../../../package.json", import.meta.url),
    );
    const pkg = JSON.parse(await readFile(manifest, "utf8")) as {
      exports: Record<string, { types: string; import: string }>;
    };

    expect(pkg.exports["./events"]).toEqual({
      types: "./stelis/dist/events.d.ts",
      import: "./stelis/dist/events.js",
    });
    const barrel = await readFile(
      fileURLToPath(new URL("../../../events.ts", import.meta.url)),
      "utf8",
    );
    expect(barrel).toContain('"./core/eventsourcing/definitions/event.js"');
    expect(barrel).toContain('"./core/eventsourcing/definitions/command.js"');
  });

  test("has no runtime imports", async () => {
    const source = await readFile(
      fileURLToPath(new URL("../definitions/event.ts", import.meta.url)),
      "utf8",
    );
    const imports = source.match(/^import .*$/gm) ?? [];

    expect(imports).not.toEqual([]);
    for (const line of imports) {
      expect(line).toMatch(/^import type /);
    }
  });
});
