import {
  afterEach,
  beforeEach,
  expect,
  expectTypeOf,
  test,
  vi,
} from "vite-plus/test";
import { z } from "zod";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import {
  buildCommandRegistry,
  command,
} from "../../eventsourcing/definitions/command.js";
import {
  CommandHandled,
  CronTriggered,
  ProcessManagerSucceeded,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { cron } from "../definitions/cron.js";
import {
  defineRunHandler,
  defineProcessManager,
  type HandlerDef,
  type ProcessManagerDef,
  type ProcessManagerRecord,
} from "../definitions/reaction.js";
import { ReactionRouter } from "../services/reaction-router.js";
import { cronKey } from "../services/cron-scheduler.js";
import { MemoryTimers } from "../services/memory-timers.js";

const Noted = event("Noted", z.object({ value: z.string() }));
const Note = command("Note", z.object({ value: z.string() }));
let store: MemoryStore;
let log: EventLog;
let router: ReactionRouter;
const executor = {
  run: vi.fn(async () => ({
    runId: "step",
    outcome: { status: "succeeded" as const, data: { exitCode: 0 } },
  })),
  kill: vi.fn(),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
  store = new MemoryStore();
  log = new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, Noted }),
    commands: buildCommandRegistry({ Note }),
  });
  executor.run.mockClear();
});

afterEach(async () => {
  await router?.stop();
  vi.useRealTimers();
});

async function start(
  processManagers: ProcessManagerRecord,
  warn = vi.fn(),
  handlers: HandlerDef[] = [],
) {
  router = new ReactionRouter({
    log,
    processManagers,
    handlers,
    executor,
    warn,
  });
  await router.start();
  return warn;
}

async function history() {
  const events: Envelope[] = [];
  for await (const event of log.read({ kinds: ["event", "command"] })) {
    events.push(event);
  }
  return events;
}

test("cron validates expressions and types the handler payload", () => {
  expect(() => cron("nope")).toThrow(/five fields/);
  expect(() => cron("0 0 30 2 *")).toThrow(/never matches/);
  defineProcessManager({
    trigger: cron("* * * * *"),
    async handler(event) {
      expectTypeOf(event.payload).toEqualTypeOf<{
        processManager: string;
        expression: string;
        scheduledAt: string;
      }>();
    },
  });
});

test("Stelis records each tick and runs only its process manager, whose command carries the tick's lineage", async () => {
  const handler = vi.fn(
    async (
      _: Envelope,
      { sendCommand }: Parameters<ProcessManagerDef["handler"]>[1],
    ) => {
      await sendCommand(Note.create({ value: "scheduled" }));
    },
  );
  const note = defineRunHandler({
    trigger: Note,
    handler: async ({ payload }, { execute, emit }) => {
      await execute({ command: "echo scheduled" });
      await emit(Noted.create({ value: payload.value }));
    },
  });
  const later = vi.fn(async () => {});
  await start(
    {
      minute: defineProcessManager({ trigger: cron("* * * * *"), handler }),
      later: defineProcessManager({
        trigger: cron("*/5 * * * *"),
        handler: later,
      }),
    },
    vi.fn(),
    [note],
  );
  expect(handler).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(handler).toHaveBeenCalledTimes(1);
  expect(later).not.toHaveBeenCalled();
  const events = await history();
  const trigger = events.find(CronTriggered.is)!;
  const sent = events.find(Note.is)!;
  const noted = events.find(Noted.is)!;
  expect(trigger.payload).toEqual({
    processManager: "minute",
    expression: "* * * * *",
    scheduledAt: new Date(2026, 0, 1, 12, 1).toISOString(),
  });
  expect(sent.causationId).toBe(trigger.id);
  expect(sent.correlationId).toBe(trigger.correlationId);
  expect(sent.processManagerId).toBe(router.snapshot()[0].processManagerId);
  expect(noted.causationId).toBe(sent.id);
  expect(noted.correlationId).toBe(trigger.correlationId);
  expect(noted.processManagerId).toBeUndefined();
  expect(router.snapshot()).toMatchObject([{ name: "minute", status: "done" }]);
  expect(events.filter(ProcessManagerSucceeded.is)).toHaveLength(1);
  expect(events.filter(CommandHandled.is)).toHaveLength(1);
  expect(executor.run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(handler).toHaveBeenCalledTimes(2);
});

test("two process managers sharing a schedule each run exactly once", async () => {
  const a = vi.fn(async () => {}),
    b = vi.fn(async () => {});
  const trigger = cron("* * * * *");
  await start({
    a: defineProcessManager({ trigger, handler: a }),
    b: defineProcessManager({ trigger, handler: b }),
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1);
});

test("scheduled instances queue behind concurrency.limit and stop aborts active handlers", async () => {
  const releases: (() => void)[] = [];
  const handler = vi.fn(
    async (
      _: Envelope,
      { signal }: Parameters<ProcessManagerDef["handler"]>[1],
    ) => {
      await new Promise<void>((resolve) => {
        releases.push(resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  );
  await start({
    slow: defineProcessManager({ trigger: cron("* * * * *"), handler }),
  });
  await vi.advanceTimersByTimeAsync(90_000);
  expect(router.snapshot().map((instance) => instance.status)).toEqual([
    "running",
    "queued",
  ]);
  releases[0]();
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(2);
  await router.stop();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(handler).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

test("ticks missed while stopped fire once on the next start, and a restart within the minute fires none", async () => {
  const handler = vi.fn(async () => {});
  const processManagers = {
    tick: defineProcessManager({ trigger: cron("* * * * *"), handler }),
  };
  await start(processManagers);
  await vi.advanceTimersByTimeAsync(30_000);
  await router.stop();
  await start(processManagers);
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(1);
  await router.stop();

  vi.setSystemTime(new Date(2026, 0, 1, 13, 0, 30));
  await start(processManagers);
  await vi.advanceTimersByTimeAsync(0);
  expect(handler).toHaveBeenCalledTimes(2);
  expect(
    (await history())
      .filter(CronTriggered.is)
      .map((e) => e.payload.scheduledAt),
  ).toEqual([
    new Date(2026, 0, 1, 12, 1).toISOString(),
    new Date(2026, 0, 1, 12, 2).toISOString(),
  ]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(handler).toHaveBeenCalledTimes(3);
});

test("a cron that never fired keeps the time its timer is already set for", async () => {
  const handler = vi.fn(async () => {});
  const timers = new MemoryTimers();
  const pending = new Date(2026, 0, 1, 12, 0, 40);
  timers.set(cronKey("tick", "* * * * *"), pending);
  router = new ReactionRouter({
    log,
    processManagers: {
      tick: defineProcessManager({ trigger: cron("* * * * *"), handler }),
    },
    executor,
    timers,
  });
  await router.start();

  expect(timers.at(cronKey("tick", "* * * * *"))).toEqual(pending);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(
    (await history())
      .filter(CronTriggered.is)
      .map((e) => e.payload.scheduledAt),
  ).toEqual([pending.toISOString()]);
  expect(handler).toHaveBeenCalledTimes(1);
});

test("a failed trigger append warns and the next minute still runs", async () => {
  const handler = vi.fn(async () => {});
  const warn = await start({
    tick: defineProcessManager({ trigger: cron("* * * * *"), handler }),
  });
  vi.spyOn(store, "append").mockRejectedValueOnce(
    new Error("database unavailable"),
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining("database unavailable"),
  );
  expect(handler).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(handler).toHaveBeenCalledTimes(1);
});

test("a distant schedule uses bounded timers without firing early", async () => {
  const handler = vi.fn(async () => {});
  await start({
    yearly: defineProcessManager({ trigger: cron("0 0 1 1 *"), handler }),
  });
  await vi.advanceTimersByTimeAsync(2 ** 31);
  expect(handler).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
});

test("shutdown waits for an in-flight tick append and never starts its handler", async () => {
  const handler = vi.fn(async () => {});
  await start({
    tick: defineProcessManager({ trigger: cron("* * * * *"), handler }),
  });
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

test("a process manager can mix events and multiple schedules without duplicate routing", async () => {
  const handler = vi.fn(async () => {});
  await start({
    mixed: defineProcessManager({
      trigger: [Noted, cron("* * * * *"), cron("*/2 * * * *")],
      handler,
    }),
  });
  expect(router.definitions()[0].triggers).toEqual([
    { kind: "event", name: "Noted" },
    {
      kind: "cron",
      expression: "* * * * *",
      nextAt: new Date(2026, 0, 1, 12, 1).getTime(),
    },
    {
      kind: "cron",
      expression: "*/2 * * * *",
      nextAt: new Date(2026, 0, 1, 12, 2).getTime(),
    },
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
