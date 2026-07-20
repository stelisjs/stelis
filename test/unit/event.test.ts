import { describe, expect, expectTypeOf, test } from "vitest";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  systemEvent,
  type Envelope,
} from "../../src/event.js";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

function envelope<P>(type: string, payload: P): Envelope<P> {
  return {
    id: "1",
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
      // @ts-expect-error — amount must be a number
      OrderPlaced.create({ orderId: "o1", amount: "nope" }),
    ).toThrow(z.ZodError);
  });
});

describe("is", () => {
  test("narrows against the matching type", () => {
    const e = envelope("OrderPlaced", { orderId: "o1", amount: 42 });
    expect(OrderPlaced.is(e)).toBe(true);
    if (OrderPlaced.is(e)) {
      expectTypeOf(e.payload).toEqualTypeOf<{ orderId: string; amount: number }>();
    }
  });

  test("rejects enveloped events of other types", () => {
    const e = envelope("OrderShipped", { orderId: "o1", carrier: "dhl" });
    expect(OrderPlaced.is(e)).toBe(false);
  });
});

describe("reserved namespace", () => {
  test("event() rejects the orchid.* namespace", () => {
    expect(() => event("orchid.Started", z.object({}))).toThrow(/reserved/);
  });

  test("systemEvent() bypasses the guard", () => {
    const def = systemEvent("orchid.Started", z.object({ pid: z.number() }));
    expect(def.name).toBe("orchid.Started");
    expect(def.create({ pid: 7 })).toEqual({
      type: "orchid.Started",
      payload: { pid: 7 },
    });
  });
});

describe("buildEventRegistry", () => {
  test("maps event names to their definitions", () => {
    const registry = buildEventRegistry({ OrderPlaced, OrderShipped });
    expect([...registry.keys()].sort()).toEqual(["OrderPlaced", "OrderShipped"]);
    expect(registry.get("OrderPlaced")).toBe(OrderPlaced);
  });

  test("rejects duplicate event names", () => {
    const Dup = event("OrderPlaced", z.object({ x: z.number() }));
    expect(() => buildEventRegistry({ OrderPlaced, Dup })).toThrow(/[Dd]uplicate/);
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
