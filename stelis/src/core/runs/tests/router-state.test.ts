import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { z } from "zod";
import {
  buildCommandRegistry,
  command,
} from "../../eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import type {
  ReadOptions,
  StoredEventRow,
} from "../../eventsourcing/ports/event-log-store.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  CommandHandled,
  CommandRejected,
  CronTriggered,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { cron } from "../definitions/cron.js";
import {
  defineHandler,
  defineProcessManager,
  type HandlerDef,
  type ProcessManagerRecord,
  type StepExecutor,
} from "../definitions/reaction.js";
import type { RouterState } from "../ports/router-state.js";
import type { Timers } from "../ports/timers.js";
import { MemoryRouterState } from "../services/memory-router-state.js";
import { MemoryTimers } from "../services/memory-timers.js";
import { ReactionRouter } from "../services/reaction-router.js";
import { routerStateContract } from "./router-state-contract.js";

const Noted = event("Noted", z.object({ value: z.string() }));
const Build = command("Build", z.object({ target: z.string() }));
const Deploy = command("Deploy", z.object({ target: z.string() }));

const registry = buildEventRegistry({ ...stelisEvents, Noted });
const commands = buildCommandRegistry({ Build, Deploy });

const noSteps: StepExecutor = {
  run: () => Promise.reject(new Error("No steps here.")),
  kill: () => Promise.resolve(),
};

const build: HandlerDef = defineHandler({
  trigger: Build,
  handler: async () => {},
});

class RecordingStore extends MemoryStore {
  positionsRead: number[] = [];

  override async *read(options?: ReadOptions): AsyncGenerator<StoredEventRow> {
    for await (const row of super.read(options)) {
      this.positionsRead.push(row.globalPosition);
      yield row;
    }
  }
}

const routers: ReactionRouter[] = [];

interface RouterOptions {
  state: RouterState;
  processManagers?: ProcessManagerRecord;
  timers?: Timers;
  warn?: (message: string) => void;
}

async function startApi(
  log: EventLog,
  options: RouterOptions,
): Promise<ReactionRouter> {
  const router = new ReactionRouter({
    log,
    handlers: [build],
    local: new Set(),
    executor: noSteps,
    claimDeadlineMs: 60_000,
    ...options,
  });
  routers.push(router);
  await router.start();
  return router;
}

async function stop(router: ReactionRouter): Promise<void> {
  routers.splice(routers.indexOf(router), 1);
  await router.stop();
}

async function note(log: EventLog, value: string): Promise<Envelope> {
  const [noted] = await log.append(Noted.create({ value }), { origin: "test" });
  return noted!;
}

async function entries<T extends Envelope>(
  log: EventLog,
  is: (event: Envelope) => event is T,
): Promise<T[]> {
  const found: T[] = [];
  for await (const event of log.read({ kinds: ["event", "command"] })) {
    if (is(event)) {
      found.push(event);
    }
  }
  return found;
}

describe("the memory router state contract", () => {
  routerStateContract(() => new MemoryRouterState());
});

describe("starting from a stored state", () => {
  let store: RecordingStore;
  let log: EventLog;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
    store = new RecordingStore();
    log = new EventLog({ store, registry, commands });
  });

  afterEach(async () => {
    for (const router of routers.splice(0)) {
      await router.stop();
    }
    vi.useRealTimers();
  });

  test("a start reads the entry at the stored position, to check it, and nothing before it", async () => {
    const state = new MemoryRouterState();
    await note(log, "one");
    await note(log, "two");
    await stop(await startApi(log, { state }));
    const stored = await store.head();
    await note(log, "three");
    await note(log, "four");
    store.positionsRead = [];

    await startApi(log, { state });

    expect(
      store.positionsRead.filter((position) => position <= stored),
    ).toEqual([stored]);
    expect(store.positionsRead).toContain(stored + 2);
  });

  test("a claim deadline that passed while the host was stopped rejects the command on the next start", async () => {
    const state = new MemoryRouterState();
    const timers = new MemoryTimers();
    const set = vi.spyOn(timers, "set");
    await note(log, "before");
    const first = await startApi(log, { state, timers });
    const [sent] = await log.append(Build.create({ target: "app" }), {
      origin: "test",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(first.inFlight()).toMatchObject([
      { commandId: sent!.id, status: "waiting" },
    ]);
    expect(set).toHaveBeenCalledWith(
      `claim:${sent!.id}`,
      new Date(sent!.timestamp.getTime() + 60_000),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await stop(first);
    const stored = await store.head();

    vi.setSystemTime(new Date(2026, 0, 1, 12, 5));
    store.positionsRead = [];
    await startApi(log, { state });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.positionsRead.filter((position) => position < stored)).toEqual(
      [],
    );
    expect(await entries(log, CommandRejected.is)).toMatchObject([
      {
        payload: {
          commandId: sent!.id,
          reason: "No machine claimed the command within 1 minute.",
        },
      },
    ]);
  });

  test("a cron tick that passed while the host was stopped fires once on the next start", async () => {
    const state = new MemoryRouterState();
    const handler = vi.fn(async () => {});
    const processManagers = {
      tick: defineProcessManager({ trigger: cron("* * * * *"), handler }),
    };
    await note(log, "before");
    const first = await startApi(log, { state, processManagers });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(handler).toHaveBeenCalledTimes(1);
    await stop(first);

    vi.setSystemTime(new Date(2026, 0, 1, 15, 0, 30));
    store.positionsRead = [];
    await startApi(log, { state, processManagers });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.positionsRead).not.toContain(1);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(
      (await entries(log, CronTriggered.is)).map((e) => e.payload.scheduledAt),
    ).toEqual([
      new Date(2026, 0, 1, 12, 1).toISOString(),
      new Date(2026, 0, 1, 12, 2).toISOString(),
    ]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(handler).toHaveBeenCalledTimes(3);
  });

  test("an instance that was awaiting when the host stopped is abandoned on the next start, and one the log never saw is gone", async () => {
    const state = new MemoryRouterState();
    const processManagers = {
      watch: defineProcessManager({
        trigger: Noted,
        handler: async (event, ctx) => {
          if (event.payload.value === "send") {
            await ctx.sendCommand(Build.create({ target: "app" }), {
              await: false,
            });
          }
          await new Promise((resolve) =>
            ctx.signal.addEventListener("abort", resolve),
          );
        },
      }),
    };
    const first = await startApi(log, { state, processManagers });
    await note(log, "send");
    await note(log, "quiet");
    await vi.advanceTimersByTimeAsync(0);
    expect(first.snapshot()).toHaveLength(2);
    await stop(first);
    const stored = await store.head();

    store.positionsRead = [];
    const second = await startApi(log, { state, processManagers });

    expect(store.positionsRead.filter((position) => position < stored)).toEqual(
      [],
    );
    expect(second.snapshot()).toMatchObject([
      { name: "watch", status: "abandoned" },
    ]);
  });

  test("a stored state from a different log is ignored", async () => {
    const state = new MemoryRouterState();
    await log.append(Build.create({ target: "app" }), { origin: "test" });
    await note(log, "one");
    const first = await startApi(log, { state });
    expect(first.inFlight()).toHaveLength(1);
    await stop(first);

    const other = new RecordingStore();
    const otherLog = new EventLog({ store: other, registry, commands });
    for (const value of ["a", "b", "c"]) {
      await note(otherLog, value);
    }
    const router = await startApi(otherLog, { state });

    expect(other.positionsRead).toContain(1);
    expect(router.inFlight()).toEqual([]);
  });

  test("a state that fails to load fails the start", async () => {
    const state: RouterState = {
      load: () => Promise.reject(new Error("disk gone")),
      save: () => Promise.resolve(),
    };

    await expect(startApi(log, { state })).rejects.toThrow("disk gone");
  });

  test("a stored open command with no handler fails the start", async () => {
    const [deploy] = await log.append(Deploy.create({ target: "app" }), {
      origin: "test",
    });
    const state = new MemoryRouterState();
    await state.save({
      position: 0,
      waitsForClaim: [Build.name],
      commands: [{ command: deploy!, runIds: [] }],
      instances: [],
      cronTicks: {},
    });

    await expect(startApi(log, { state })).rejects.toThrow(
      `"Deploy" (${deploy!.id})`,
    );
  });

  test("a fired key the router does not know does nothing", async () => {
    let fire: (key: string) => void = () => {};
    const timers: Timers = {
      set: () => {},
      clear: () => {},
      at: () => undefined,
      onFire: (fired) => {
        fire = fired;
      },
    };
    const warn = vi.fn();
    const processManagers = {
      tick: defineProcessManager({
        trigger: cron("* * * * *"),
        handler: async () => {},
      }),
    };
    await startApi(log, {
      state: new MemoryRouterState(),
      timers,
      warn,
      processManagers,
    });
    const head = await store.head();

    fire("claim:no-such-command");
    fire("cron:gone:* * * * *");
    await vi.advanceTimersByTimeAsync(0);

    expect(await store.head()).toBe(head);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("process managers whose host went away", () => {
  let log: EventLog;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
    log = new EventLog({ store: new MemoryStore(), registry, commands });
  });

  afterEach(async () => {
    for (const router of routers.splice(0)) {
      await router.stop();
    }
    vi.useRealTimers();
  });

  async function goAway(
    router: ReactionRouter,
    state: RouterState,
  ): Promise<RouterState> {
    await vi.advanceTimersByTimeAsync(0);
    const kept = await state.load();
    await stop(router);
    const after = new MemoryRouterState();
    await after.save(kept!);
    return after;
  }

  async function handle(build: Envelope): Promise<void> {
    await log.append(
      CommandHandled.create({ commandId: build.id, command: Build.name }),
      { origin: "test", causationId: build.id },
    );
  }

  test("an instance awaiting a command starts over, and the command it sent answers with its outcome instead of being sent again", async () => {
    const calls: string[] = [];
    const processManagers = {
      release: defineProcessManager({
        trigger: Noted,
        handler: async (_event, ctx) => {
          calls.push("called");
          const built = await ctx.sendCommand(Build.create({ target: "app" }));
          if (ctx.signal.aborted) {
            return;
          }
          calls.push(built.status);
          await ctx.sendCommand(Build.create({ target: "docs" }), {
            await: false,
          });
        },
      }),
    };
    const state = new MemoryRouterState();
    const first = await startApi(log, { state, processManagers });
    await note(log, "go");
    const kept = await goAway(first, state);
    const [app] = await entries(log, Build.is);
    await handle(app!);

    const second = await startApi(log, { state: kept, processManagers });
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toEqual(["called", "called", "done"]);
    expect(
      (await entries(log, Build.is)).map((entry) => entry.payload.target),
    ).toEqual(["app", "docs"]);
    expect(second.snapshot()).toMatchObject([
      { name: "release", status: "done" },
    ]);
  });

  test("a started-over instance waits for a command that ends after the start", async () => {
    const seen: string[] = [];
    const processManagers = {
      release: defineProcessManager({
        trigger: Noted,
        handler: async (_event, ctx) => {
          const built = await ctx.sendCommand(Build.create({ target: "app" }));
          if (!ctx.signal.aborted) {
            seen.push(built.status);
          }
        },
      }),
    };
    const state = new MemoryRouterState();
    const first = await startApi(log, { state, processManagers });
    await note(log, "go");
    const kept = await goAway(first, state);

    await startApi(log, { state: kept, processManagers });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
    const [app] = await entries(log, Build.is);
    await handle(app!);
    await vi.advanceTimersByTimeAsync(0);

    expect(seen).toEqual(["done"]);
    expect(await entries(log, Build.is)).toHaveLength(1);
  });

  test("a queued instance starts once the started-over instance ahead of it ends", async () => {
    const processManagers = {
      release: defineProcessManager({
        trigger: Noted,
        concurrency: { limit: 1, onOverlap: "queue", key: () => "one" },
        handler: async (event, ctx) => {
          await ctx.sendCommand(Build.create({ target: event.payload.value }));
        },
      }),
    };
    const state = new MemoryRouterState();
    const first = await startApi(log, { state, processManagers });
    await note(log, "a");
    await note(log, "b");
    const kept = await goAway(first, state);

    const second = await startApi(log, { state: kept, processManagers });
    await vi.advanceTimersByTimeAsync(0);
    expect(second.snapshot().map(({ status }) => status)).toEqual([
      "running",
      "queued",
    ]);
    const [a] = await entries(log, Build.is);
    await handle(a!);
    await vi.advanceTimersByTimeAsync(0);

    expect(
      (await entries(log, Build.is)).map((entry) => entry.payload.target),
    ).toEqual(["a", "b"]);
    expect(second.snapshot().map(({ status }) => status)).toEqual([
      "done",
      "running",
    ]);
  });

  test("a debounce that was waiting fires at its time on the next start", async () => {
    const seen: string[] = [];
    const processManagers = {
      titles: defineProcessManager({
        trigger: Noted,
        debounce: 60_000,
        handler: async (event) => {
          seen.push(event.payload.value);
        },
      }),
    };
    const state = new MemoryRouterState();
    const first = await startApi(log, { state, processManagers });
    await note(log, "a");
    await vi.advanceTimersByTimeAsync(30_000);
    const kept = await goAway(first, state);

    await startApi(log, { state: kept, processManagers });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(seen).toEqual(["a"]);
  });

  test("a started-over body that sends another command than before fails", async () => {
    let calls = 0;
    const processManagers = {
      release: defineProcessManager({
        trigger: Noted,
        handler: async (_event, ctx) => {
          calls++;
          await ctx.sendCommand(
            calls === 1
              ? Build.create({ target: "app" })
              : Deploy.create({ target: "app" }),
          );
        },
      }),
    };
    const state = new MemoryRouterState();
    const first = await startApi(log, { state, processManagers });
    await note(log, "go");
    const kept = await goAway(first, state);

    const second = await startApi(log, { state: kept, processManagers });
    await vi.advanceTimersByTimeAsync(0);

    expect(second.snapshot()).toMatchObject([
      {
        status: "failed",
        error: expect.stringContaining(
          'sent "Deploy" where its earlier call sent "Build"',
        ),
      },
    ]);
  });
});
