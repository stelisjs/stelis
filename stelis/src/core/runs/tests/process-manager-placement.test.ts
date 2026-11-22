import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, expect, test, vi } from "vite-plus/test";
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
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { provideAsyncContext } from "../../eventsourcing/services/send-scope.js";
import {
  CronTriggered,
  Started,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { cron } from "../definitions/cron.js";
import {
  defineHandler,
  defineProcessManager,
  type ProcessManagerRecord,
  type StepExecutor,
} from "../definitions/reaction.js";
import {
  ReactionRouter,
  type ReactionRouterOptions,
} from "../services/reaction-router.js";

provideAsyncContext(new AsyncLocalStorage());

const StageEnded = event("StageEnded", z.object({}));
const Note = command("Note", z.object({}));
const executor: StepExecutor = {
  run: () => Promise.reject(new Error("No steps here.")),
  kill: () => Promise.resolve(),
};
const routers: ReactionRouter[] = [];

afterEach(async () => {
  for (const router of routers.splice(0)) {
    await router.stop();
  }
  vi.useRealTimers();
});

function openLog(): EventLog {
  return new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ ...stelisEvents, StageEnded }),
    commands: buildCommandRegistry({ Note }),
  });
}

async function startRouter(options: Omit<ReactionRouterOptions, "executor">) {
  const router = new ReactionRouter({ ...options, executor });
  routers.push(router);
  await router.start();
  return router;
}

async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 2_000; attempt++) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

test("each process starts only the process managers of the groups it runs", async () => {
  const log = openLog();
  const startNextStage = vi.fn(async () => {});
  const listenForMessages = vi.fn(async () => {});
  const processManagers: ProcessManagerRecord = {
    startNextStage: defineProcessManager({
      trigger: StageEnded,
      handler: startNextStage,
    }),
    listenForMessages: defineProcessManager({
      trigger: Started,
      handler: listenForMessages,
    }),
  };
  await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(["startNextStage"]),
  });
  await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(["listenForMessages"]),
    api: false,
  });

  await log.append(StageEnded.create({}), { origin: "test" });
  await until(() => startNextStage.mock.calls.length === 1, "startNextStage");
  await log.append(Started.create({}), { origin: "stelis" });
  await until(
    () => listenForMessages.mock.calls.length === 1,
    "listenForMessages",
  );

  expect(startNextStage).toHaveBeenCalledTimes(1);
  expect(listenForMessages).toHaveBeenCalledTimes(1);
});

test("the API lists an instance another process started, and hears how it ended", async () => {
  const log = openLog();
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const processManagers: ProcessManagerRecord = {
    listenForMessages: defineProcessManager({
      trigger: Started,
      async handler(_, { sendCommand }) {
        await sendCommand(Note.create({}));
        await released;
      },
    }),
  };
  const api = await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(),
    handlers: [defineHandler({ trigger: Note, handler: async () => {} })],
  });
  await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(["listenForMessages"]),
    api: false,
  });

  await log.append(Started.create({}), { origin: "stelis" });
  await until(() => api.snapshot().length === 1, "the instance on the API");
  const [instance] = api.snapshot();
  expect(instance).toMatchObject({
    name: "listenForMessages",
    status: "running",
  });
  const outcome = api.awaitInstance(
    instance!.processManagerId,
    AbortSignal.timeout(5_000),
  );
  release();

  expect(await outcome).toMatchObject({
    name: "listenForMessages",
    status: "succeeded",
  });
  expect(api.definitions().map((def) => def.name)).toEqual([
    "listenForMessages",
  ]);
});

test("only the process that runs a cron's process manager schedules it", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
  const log = openLog();
  const minute = vi.fn(async () => {});
  const processManagers: ProcessManagerRecord = {
    minute: defineProcessManager({
      trigger: cron("* * * * *"),
      handler: minute,
    }),
  };
  const api = await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(),
  });
  const machine = await startRouter({
    log,
    processManagers,
    localProcessManagers: new Set(["minute"]),
    api: false,
  });

  await vi.advanceTimersByTimeAsync(30_000);

  expect(minute).toHaveBeenCalledTimes(1);
  const ticks: Envelope[] = [];
  for await (const entry of log.read({ types: [CronTriggered.name] })) {
    ticks.push(entry);
  }
  expect(ticks).toHaveLength(1);
  expect(api.definitions()[0]!.triggers[0]).toMatchObject({
    nextAt: undefined,
  });
  expect(machine.definitions()[0]!.triggers[0]).toMatchObject({
    nextAt: new Date(2026, 0, 1, 12, 2).getTime(),
  });
});
