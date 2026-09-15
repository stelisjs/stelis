import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { event } from "../../event-store/event.js";
import { setDispatch, task, type DispatchHook } from "../task.js";

const Shipped = event("Shipped", z.object({ trackingId: z.string() }));
const Failed = event("Failed", z.object({ reason: z.string() }));

const shipOrder = task({
  input: z.object({ orderId: z.string(), amount: z.number() }),
  onSuccess: Shipped,
  onFail: Failed,
  prompt: ({ input }) => `Ship order ${input.orderId}.`,
});

afterEach(() => {
  setDispatch(undefined);
});

describe("definition", () => {
  test("carries the input schema, the outcome events and the prompt", () => {
    expect(shipOrder.input).toBeDefined();
    expect(shipOrder.onSuccess).toBe(Shipped);
    expect(shipOrder.onFail).toBe(Failed);
    expect(
      shipOrder.prompt({
        taskId: "t-1",
        taskType: "shipOrder",
        input: { orderId: "o1", amount: 1 },
      }),
    ).toBe("Ship order o1.");
  });
});

// A task whose type and input say what the work is needs no prose, and nothing
// stands in for the prompt it does not have.
describe("a definition with no prompt", () => {
  const sweep = task({
    input: z.object({ path: z.string() }),
    onSuccess: Shipped,
    onFail: Failed,
  });

  test("is a task like any other, with no prompt to render", () => {
    expect(sweep.prompt).toBeUndefined();
    expect(sweep.onSuccess).toBe(Shipped);
    expect(sweep.input.parse({ path: "/tmp" })).toEqual({ path: "/tmp" });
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
      onFail: Failed,
      prompt: () => "ship it",
    });
    withDefault({ orderId: "o1" });

    expect(hook).toHaveBeenCalledWith(withDefault, { orderId: "o1", amount: 1 });
  });

  test("throws the zod error on invalid input", () => {
    setDispatch(vi.fn<DispatchHook>());
    expect(() => shipOrder({ orderId: "o1", amount: "nope" } as never)).toThrow(z.ZodError);
  });

  test("throws a clear error when no runtime is installed", () => {
    expect(() => shipOrder({ orderId: "o1", amount: 42 })).toThrow(/no stelis runtime/);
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
