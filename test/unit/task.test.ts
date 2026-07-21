import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { event } from "../../src/event.js";
import { setDispatch, task, type DispatchHook } from "../../src/task.js";

const Shipped = event("Shipped", z.object({ trackingId: z.string() }));
const NeedsInfo = event("NeedsInfo", z.object({ question: z.string() }));
const Failed = event("Failed", z.object({ reason: z.string() }));

const shipOrder = task({
  input: z.object({ orderId: z.string(), amount: z.number() }),
  onSuccess: Shipped,
  onAsk: NeedsInfo,
  onFail: Failed,
});

afterEach(() => {
  setDispatch(undefined);
});

describe("definition", () => {
  test("carries the input schema and outcome events", () => {
    expect(shipOrder.input).toBeDefined();
    expect(shipOrder.onSuccess).toBe(Shipped);
    expect(shipOrder.onAsk).toBe(NeedsInfo);
    expect(shipOrder.onFail).toBe(Failed);
  });
});

describe("dispatch", () => {
  test("invokes the injected hook with the definition and validated input", () => {
    const hook = vi.fn<DispatchHook>();
    setDispatch(hook);

    shipOrder({ orderId: "o1", amount: 42 });

    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith(shipOrder, { orderId: "o1", amount: 42 });
  });

  test("invokes the hook with input parsed by the schema, not the raw argument", () => {
    const hook = vi.fn<DispatchHook>();
    setDispatch(hook);

    const withDefault = task({
      input: z.object({ orderId: z.string(), amount: z.number().default(1) }),
      onSuccess: Shipped,
      onAsk: NeedsInfo,
      onFail: Failed,
    });
    withDefault({ orderId: "o1" });

    expect(hook).toHaveBeenCalledWith(withDefault, { orderId: "o1", amount: 1 });
  });

  test("throws the zod error on invalid input", () => {
    setDispatch(vi.fn<DispatchHook>());
    expect(() =>
      shipOrder({ orderId: "o1", amount: "nope" } as never),
    ).toThrow(z.ZodError);
  });

  test("throws a clear error when no runtime is installed", () => {
    expect(() => shipOrder({ orderId: "o1", amount: 42 })).toThrow(
      /no orchid runtime/,
    );
  });
});

describe("type inference", () => {
  test("dispatch input infers from the schema", () => {
    expectTypeOf<z.infer<typeof shipOrder.input>>().toEqualTypeOf<{
      orderId: string;
      amount: number;
    }>();
    expectTypeOf(shipOrder).toBeCallableWith({ orderId: "o1", amount: 1 });
  });

  test("rejects dispatch input that doesn't match the schema", () => {
    // Wrapped because the `@ts-expect-error` call still runs at runtime.
    expect(() => {
      // @ts-expect-error unknown field, and missing the required fields
      shipOrder({ bogus: 1 });
    }).toThrow();
  });
});
