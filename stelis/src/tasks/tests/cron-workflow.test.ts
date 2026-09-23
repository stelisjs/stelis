import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { EventLog } from "../../event-store/event-log.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { CronTriggered, stelisEvents, WorkflowSucceeded } from "../../stelisEvents.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { cron } from "../cron.js";
import { defineWorkflow, type WorkflowDef } from "../workflow.js";
import { WorkflowRouter } from "../workflow-router.js";

const Noted = event("Noted", z.object({ value: z.string() }));
let store: MemoryStore;
let log: EventLog;
let router: WorkflowRouter;
const executor = {
  run: vi.fn(async () => ({
    taskId: "step",
    outcome: { status: "succeeded" as const, data: { exitCode: 0 } },
  })),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
  store = new MemoryStore();
  log = new EventLog({ store, registry: buildEventRegistry({ ...stelisEvents, Noted }) });
  executor.run.mockClear();
});

afterEach(async () => {
  await router?.stop();
  vi.useRealTimers();
});

async function start(workflows: WorkflowDef[], warn = vi.fn()) {
  router = new WorkflowRouter({ log, workflows, executor, warn });
  await router.start();
  return warn;
}

async function history() {
  const events: Envelope[] = [];
  for await (const event of log.read()) events.push(event);
  return events;
}

test("cron validates expressions and types the handler payload", () => {
  expect(() => cron("nope")).toThrow(/five fields/);
  expect(() => cron("0 0 30 2 *")).toThrow(/never matches/);
  defineWorkflow({
    name: "typed",
    trigger: cron("* * * * *"),
    async handler(event) {
      expectTypeOf(event.payload).toEqualTypeOf<{
        workflow: string;
        expression: string;
        scheduledAt: string;
      }>();
    },
  });
});

test("Stelis records each tick and runs only its workflow with normal step and event lineage", async () => {
  const handler = vi.fn(
    async (_: Envelope, { execute, emit }: Parameters<WorkflowDef["handler"]>[1]) => {
      await execute({ command: "echo scheduled" });
      await emit(Noted.create({ value: "scheduled" }));
    },
  );
  const later = vi.fn(async () => {});
  await start([
    defineWorkflow({ name: "minute", trigger: cron("* * * * *"), handler }),
    defineWorkflow({ name: "later", trigger: cron("*/5 * * * *"), handler: later }),
  ]);
  expect(handler).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(handler).toHaveBeenCalledTimes(1);
  expect(later).not.toHaveBeenCalled();
  const events = await history();
  const trigger = events.find(CronTriggered.is)!;
  const noted = events.find(Noted.is)!;
  expect(trigger.payload).toEqual({
    workflow: "minute",
    expression: "* * * * *",
    scheduledAt: new Date(2026, 0, 1, 12, 1).toISOString(),
  });
  expect(noted.causationId).toBe(trigger.id);
  expect(noted.correlationId).toBe(trigger.correlationId);
  expect(noted.workflowId).toBe(router.snapshot()[0].workflowId);
  expect(router.snapshot()[0]).toMatchObject({ name: "minute", status: "done", stepsCompleted: 1 });
  expect(events.filter(WorkflowSucceeded.is)).toHaveLength(1);
  expect(executor.run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(handler).toHaveBeenCalledTimes(2);
});

test("two workflows sharing a schedule each run exactly once", async () => {
  const a = vi.fn(async () => {}),
    b = vi.fn(async () => {});
  const trigger = cron("* * * * *");
  await start([
    defineWorkflow({ name: "a", trigger, handler: a }),
    defineWorkflow({ name: "b", trigger, handler: b }),
  ]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1);
});

test("scheduled instances queue behind concurrency.limit and stop aborts active handlers", async () => {
  const releases: (() => void)[] = [];
  const handler = vi.fn(async (_: Envelope, { signal }: Parameters<WorkflowDef["handler"]>[1]) => {
    await new Promise<void>((resolve) => {
      releases.push(resolve);
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  });
  await start([defineWorkflow({ name: "slow", trigger: cron("* * * * *"), handler })]);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(router.snapshot().map((instance) => instance.status)).toEqual(["running", "queued"]);
  releases[0]();
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(2);
  await router.stop();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(handler).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

test("restart ignores historical ticks and missed minutes", async () => {
  const handler = vi.fn(async () => {});
  const workflows = [defineWorkflow({ name: "tick", trigger: cron("* * * * *"), handler })];
  await start(workflows);
  await vi.advanceTimersByTimeAsync(30_000);
  await router.stop();
  vi.setSystemTime(new Date(2026, 0, 1, 13, 0, 30));
  await start(workflows);
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(handler).toHaveBeenCalledTimes(2);
});

test("a failed trigger append warns and the next minute still runs", async () => {
  const handler = vi.fn(async () => {});
  const warn = await start([defineWorkflow({ name: "tick", trigger: cron("* * * * *"), handler })]);
  vi.spyOn(store, "append").mockRejectedValueOnce(new Error("database unavailable"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("database unavailable"));
  expect(handler).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(handler).toHaveBeenCalledTimes(1);
});

test("a distant schedule uses bounded timers without firing early", async () => {
  const handler = vi.fn(async () => {});
  await start([defineWorkflow({ name: "yearly", trigger: cron("0 0 1 1 *"), handler })]);
  await vi.advanceTimersByTimeAsync(2 ** 31);
  expect(handler).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
});

test("shutdown waits for an in-flight tick append and never starts its handler", async () => {
  const handler = vi.fn(async () => {});
  await start([defineWorkflow({ name: "tick", trigger: cron("* * * * *"), handler })]);
  const append = store.append.bind(store);
  let release!: () => void;
  vi.spyOn(store, "append").mockImplementationOnce(async (batch) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return append(batch);
  });
  await vi.advanceTimersByTimeAsync(30_000);
  let stopped = false;
  const stopping = router.stop().then(() => {
    stopped = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(stopped).toBe(false);
  release();
  await stopping;
  expect(handler).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("a workflow can mix events and multiple schedules without duplicate routing", async () => {
  const handler = vi.fn(async () => {});
  await start([
    defineWorkflow({
      name: "mixed",
      trigger: [Noted, cron("* * * * *"), cron("*/2 * * * *")],
      handler,
    }),
  ]);
  expect(router.definitions()[0].triggers).toEqual([
    { kind: "event", name: "Noted" },
    { kind: "cron", expression: "* * * * *", nextAt: new Date(2026, 0, 1, 12, 1).getTime() },
    { kind: "cron", expression: "*/2 * * * *", nextAt: new Date(2026, 0, 1, 12, 2).getTime() },
  ]);
  await log.append(Noted.create({ value: "manual" }), { origin: "test" });
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(handler).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(handler).toHaveBeenCalledTimes(4);
  await router.stop();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(handler).toHaveBeenCalledTimes(4);
});
