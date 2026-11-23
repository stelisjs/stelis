import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import {
  buildCommandRegistry,
  command,
} from "../../eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { provideAsyncContext } from "../../eventsourcing/services/send-scope.js";
import {
  CommandClaimed,
  CommandFailed,
  CommandRejected,
  MachineStarted,
  MachineStopped,
  RunFailed,
  RunStarted,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  ReopenRun,
  stelisCommands,
} from "../../system/commands/stelis-commands.js";
import { commandEnd } from "../../system/projections/command-end.js";
import { STEP_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { logClaims, type MachineIdentity } from "../services/command-claims.js";
import { Machines } from "../services/machines.js";
import {
  defineHandler,
  type HandlerDef,
  type QueryHandlerDef,
  type StepExecutor,
} from "../definitions/reaction.js";
import { ReactionRouter } from "../services/reaction-router.js";
import {
  publishTerminals,
  remoteTerminals,
  TERMINAL_IN,
} from "../services/remote-terminals.js";
import { RunBoard } from "../services/run-board.js";
import { runHandlers } from "../handlers/run-handlers.js";
import { reopenRunHandler } from "../handlers/reopen-run.js";
import { RunService } from "../services/run-service.js";
import { replayThenFollow, type TerminalHost } from "../services/terminals.js";
import { MemorySignals } from "../services/memory-signals.js";
import type { AnnouncedMachine, MachineLink } from "../ports/machine-link.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";

provideAsyncContext(new AsyncLocalStorage());

const Build = command("Build", z.object({ target: z.string() }), {
  result: z.object({ builtBy: z.string() }),
});
const BuildOn = command("BuildOn", z.object({ on: z.string() }), {
  result: z.object({ builtBy: z.string() }),
});
const Hang = command("Hang", z.object({}));
const Note = command("Note", z.object({}));

const registry = buildEventRegistry(stelisEvents);
const commands = buildCommandRegistry({
  ...stelisCommands,
  Build,
  BuildOn,
  Hang,
  Note,
});

const noSteps: StepExecutor = {
  run: () => Promise.reject(new Error("No steps here.")),
  kill: () => Promise.resolve(),
};

interface Proc {
  name: string;
  log: EventLog;
  router: ReactionRouter;
  runBoard: RunBoard;
  runService: RunService;
  identity?: MachineIdentity;
  ran: string[];
  reopened: string[];
  stop(): Promise<void>;
}

interface ProcOptions {
  runs: ("api" | "machine")[];
  name?: string;
  claimDeadlineMs?: number;
}

const running: Proc[] = [];

afterEach(async () => {
  for (const proc of running.splice(0).reverse()) {
    await proc.stop();
  }
});

function machineHandlers(name: string, ran: string[]): HandlerDef[] {
  return [
    defineHandler({
      trigger: Build,
      handler: async () => {
        ran.push("Build");
        return { builtBy: name };
      },
    }),
    defineHandler({
      trigger: BuildOn,
      machine: ({ payload }) => payload.on,
      handler: async () => {
        ran.push("BuildOn");
        return { builtBy: name };
      },
    }),
    defineHandler({
      trigger: Hang,
      handler: async (_command, { signal }) => {
        ran.push("Hang");
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve),
        );
      },
    }),
    reopenRunHandler,
  ];
}

async function spawn(store: MemoryStore, options: ProcOptions): Promise<Proc> {
  const name = options.name ?? options.runs.join("+");
  const log = new EventLog({ store, registry, commands });
  const unfollow = await log.follow();
  const runBoard = new RunBoard({ log });
  await runBoard.start();
  const runService = new RunService({
    log,
    runBoard,
    isCommandRunning: (commandId) => router.isRunning(commandId),
  });
  const ran: string[] = [];
  const reopened: string[] = [];
  const api = options.runs.includes("api");
  const identity = api ? undefined : { machineId: uuidv7(), machine: name };
  const onMachine = machineHandlers(name, ran);
  const withApi: (HandlerDef | QueryHandlerDef)[] = [
    defineHandler({
      trigger: Note,
      handler: async () => {
        ran.push("Note");
      },
    }),
    ...runHandlers({ runs: runService, reactions: () => router }),
  ];
  const router: ReactionRouter = new ReactionRouter({
    log,
    handlers: [...onMachine, ...withApi],
    local: new Set([
      ...(options.runs.includes("machine") ? onMachine : []),
      ...(api ? withApi : []),
    ]),
    api,
    host: {
      sessions: {
        run: () => Promise.reject(new Error("No sessions here.")),
        readTitle: () => Promise.resolve(undefined),
      },
      reopens: {
        reopen: () => {
          reopened.push(name);
          return undefined;
        },
      },
    },
    executor: noSteps,
    ...(identity === undefined ? {} : { claims: logClaims(log, identity) }),
    ...(options.claimDeadlineMs === undefined
      ? {}
      : { claimDeadlineMs: options.claimDeadlineMs }),
    runs: runService,
  });
  await router.start();
  const proc: Proc = {
    name,
    log,
    router,
    runBoard,
    runService,
    ...(identity === undefined ? {} : { identity }),
    ran,
    reopened,
    async stop() {
      await router.stop();
      runBoard.stop();
      unfollow();
    },
  };
  running.push(proc);
  return proc;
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

async function send(
  proc: Proc,
  pending: Parameters<EventLog["append"]>[0],
): Promise<Envelope> {
  const [envelope] = await proc.log.append(pending, { origin: "test" });
  return envelope!;
}

function entries(store: MemoryStore, type: string): StoredLike[] {
  return store.committed.filter((row) => row.type === type) as StoredLike[];
}

type StoredLike = {
  payload: Record<string, unknown>;
  streamId: string;
  version: number | null;
};

describe("claiming a machine command", () => {
  test("two machines see one command and only one of them runs its handler", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const b = await spawn(store, { runs: ["machine"], name: "b" });

    const sent = await send(apiProc, Build.create({ target: "app" }));
    const outcome = await apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome.status).toBe("done");
    expect([...a.ran, ...b.ran]).toEqual(["Build"]);
    expect(outcome.result).toEqual({ builtBy: a.ran.length === 1 ? "a" : "b" });
    expect(entries(store, CommandClaimed.name)).toHaveLength(1);
    expect(outcome.caused).toEqual([]);
  });

  test("the command's stream holds its claim at version 1 and its end at version 2", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    await spawn(store, { runs: ["machine"], name: "a" });

    const sent = await send(apiProc, Build.create({ target: "app" }));
    await apiProc.router.awaitCommand(sent, AbortSignal.timeout(5_000));

    expect(
      store.committed
        .filter((row) => row.streamId === `stelis.command-${sent.id}`)
        .map((row) => [row.type, row.version]),
    ).toEqual([
      ["stelis.CommandClaimed", 1],
      ["stelis.CommandHandled", 2],
    ]);
  });

  test("a command waits for a machine, and a machine that starts later claims it", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });

    const sent = await send(apiProc, Build.create({ target: "app" }));
    const early = await apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(20),
    );
    expect(early).toMatchObject({ status: "pending", waiting: true });
    expect(apiProc.router.inFlight()).toEqual([
      expect.objectContaining({ commandId: sent.id, status: "waiting" }),
    ]);

    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const outcome = await apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome).toMatchObject({ status: "done", result: { builtBy: "a" } });
    expect(a.ran).toEqual(["Build"]);
    expect(apiProc.router.inFlight()).toEqual([]);
  });

  test("the API process lists a claimed command as running on its machine", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });

    const sent = await send(apiProc, Hang.create({}));
    await until(
      () => apiProc.router.inFlight()[0]?.status === "running",
      "the claim",
    );

    expect(apiProc.router.inFlight()).toEqual([
      expect.objectContaining({
        commandId: sent.id,
        status: "running",
        machine: "a",
        machineId: a.identity!.machineId,
      }),
    ]);
  });

  test("a command no machine claims before the deadline is rejected, and a later claim loses", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"], claimDeadlineMs: 30 });

    const sent = await send(apiProc, Build.create({ target: "app" }));
    const outcome = await apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "No machine claimed the command within 30 ms.",
    });
    const a = await spawn(store, {
      runs: ["machine"],
      name: "a",
      claimDeadlineMs: 30,
    });
    expect(await logClaims(a.log, a.identity!).claim(sent)).toBe(false);
    await tick();
    expect(a.ran).toEqual([]);
    expect(entries(store, CommandRejected.name)).toHaveLength(1);
  });

  test("a command that names a machine is claimed by that machine only", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const b = await spawn(store, { runs: ["machine"], name: "b" });

    for (let i = 0; i < 3; i++) {
      const sent = await send(apiProc, BuildOn.create({ on: "b" }));
      const outcome = await apiProc.router.awaitCommand(
        sent,
        AbortSignal.timeout(5_000),
      );
      expect(outcome.result).toEqual({ builtBy: "b" });
    }
    expect(a.ran).toEqual([]);
    expect(b.ran).toEqual(["BuildOn", "BuildOn", "BuildOn"]);
  });

  test("ReopenRun goes to the machine that started the run", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const b = await spawn(store, { runs: ["machine"], name: "b" });
    await apiProc.log.append(
      RunStarted.create({
        runId: "run-1",
        runType: STEP_RUN_TYPE,
        tags: {},
        ...b.identity!,
      }),
      { origin: "test", runId: "run-1" },
    );
    await until(
      () =>
        [apiProc, a, b].every(
          (proc) => proc.runBoard.get("run-1") !== undefined,
        ),
      "the run on every board",
    );

    const sent = await send(apiProc, ReopenRun.create({ runId: "run-1" }));
    const outcome = await apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome.status).toBe("done");
    expect([...a.reopened, ...b.reopened]).toEqual(["b"]);
  });

  test("a command in the API's group runs on the API process, and a machine awaiting it hears its end", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });

    const sent = await send(a, Note.create({}));
    const outcome = await a.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome.status).toBe("done");
    expect(apiProc.ran).toEqual(["Note"]);
    expect(a.ran).toEqual([]);
  });

  test("a process that runs the API and every group claims nothing", async () => {
    const store = new MemoryStore();
    const both = await spawn(store, { runs: ["api", "machine"] });

    const sent = await send(both, Build.create({ target: "app" }));
    const outcome = await both.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );

    expect(outcome).toMatchObject({
      status: "done",
      result: { builtBy: "api+machine" },
    });
    expect(entries(store, CommandClaimed.name)).toEqual([]);
    expect(
      store.committed.every(
        (row) => !row.streamId.startsWith("stelis.command-"),
      ),
    ).toBe(true);
  });
});

class FakeLink implements MachineLink {
  readonly #listeners = new Set<(open: boolean) => void>();

  async join(): Promise<AnnouncedMachine[]> {
    return [];
  }

  onConnection(listener: (open: boolean) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(open: boolean): void {
    for (const listener of this.#listeners) {
      listener(open);
    }
  }
}

const noTerminals = { snapshot: () => [], onChange: () => () => {} };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("losing a machine", () => {
  test("a machine whose socket stays closed has its commands and runs fail, and nothing runs them again", async () => {
    const store = new MemoryStore();
    const signals = new MemorySignals();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const link = new FakeLink();
    const timing = { lostAfterMs: 60 };
    const runsOf = (proc: Proc) => ({
      all: () => proc.runBoard.all(),
      fail: async (runId: string, data: Record<string, unknown>) => {
        await proc.runService.fail(runId, data);
      },
    });
    const watching = new Machines({
      log: apiProc.log,
      signals,
      commands: () => apiProc.router.inFlight(),
      runs: runsOf(apiProc),
      ...timing,
    });
    await watching.start();
    const announcing = new Machines({
      log: a.log,
      signals,
      commands: () => a.router.inFlight(),
      runs: runsOf(a),
      link,
      lostAfterMs: 60_000,
    });
    await announcing.start();
    let lost = false;
    watching.opened({ ...a.identity!, groups: [] });
    await announcing.announce(
      a.identity!,
      [],
      noTerminals,
      () => (lost = true),
    );
    watching.watch();

    const sent = await send(apiProc, Hang.create({}));
    await until(
      () => apiProc.router.inFlight()[0]?.status === "running",
      "the claim",
    );
    await apiProc.log.append(
      RunStarted.create({
        runId: "run-1",
        runType: STEP_RUN_TYPE,
        tags: { commandId: sent.id },
        ...a.identity!,
      }),
      { origin: "test", runId: "run-1" },
    );
    await until(
      () => apiProc.runBoard.get("run-1") !== undefined,
      "the run on the API board",
    );
    const awaiting = apiProc.router.awaitCommand(
      sent,
      AbortSignal.timeout(5_000),
    );
    watching.closed(a.identity!.machineId, false);
    link.set(false);

    expect(await awaiting).toMatchObject({
      status: "failed",
      reason: 'Machine "a" was lost before the command finished.',
    });
    await until(() => lost, "the machine to hear it was lost");
    await until(
      () => apiProc.runBoard.get("run-1")?.status === "failed",
      "the run to fail",
    );
    expect(entries(store, RunFailed.name).map((row) => row.payload)).toEqual([
      {
        runId: "run-1",
        data: { reason: 'Machine "a" was lost before the run finished.' },
      },
    ]);
    expect(
      entries(store, MachineStopped.name).map((row) => row.payload["reason"]),
    ).toEqual(["lost"]);

    await watching.stop();
    await announcing.stop();
    await a.stop();
    expect(
      store.committed.filter((row) => commandEndFor(row, sent.id)),
    ).toHaveLength(1);
    expect(entries(store, CommandFailed.name)).toHaveLength(1);
  });

  test("a machine that starts under the name of one that never stopped loses the earlier one", async () => {
    const store = new MemoryStore();
    const signals = new MemorySignals();
    const apiProc = await spawn(store, { runs: ["api"] });
    const first = await spawn(store, { runs: ["machine"], name: "a" });
    const machinesOf = (proc: Proc) =>
      new Machines({
        log: proc.log,
        signals,
        commands: () => proc.router.inFlight(),
        runs: { all: () => [], fail: async () => {} },
      });
    const firstMachines = machinesOf(first);
    await firstMachines.start();
    await firstMachines.announce(first.identity!, [], noTerminals, () => {});
    const sent = await send(apiProc, Hang.create({}));
    await until(() => first.ran.length === 1, "the first machine to run it");

    const second = await spawn(store, { runs: ["machine"], name: "a" });
    const secondMachines = machinesOf(second);
    await secondMachines.start();
    await secondMachines.announce(second.identity!, [], noTerminals, () => {});

    expect(
      await apiProc.router.awaitCommand(sent, AbortSignal.timeout(5_000)),
    ).toMatchObject({
      status: "failed",
    });
    expect(second.ran).toEqual([]);
    expect(
      entries(store, MachineStopped.name).map((row) => row.payload),
    ).toEqual([
      { machineId: first.identity!.machineId, machine: "a", reason: "lost" },
    ]);
    await firstMachines.stop();
    await secondMachines.stop();
  });

  test("a machine whose socket reopens within lostAfterMs carries on", async () => {
    const store = new MemoryStore();
    const signals = new MemorySignals();
    const apiProc = await spawn(store, { runs: ["api"] });
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const watching = new Machines({
      log: apiProc.log,
      signals,
      commands: () => apiProc.router.inFlight(),
      runs: { all: () => apiProc.runBoard.all(), fail: async () => {} },
      lostAfterMs: 60,
    });
    await watching.start();
    const announcing = new Machines({
      log: a.log,
      signals,
      commands: () => a.router.inFlight(),
      runs: { all: () => [], fail: async () => {} },
    });
    await announcing.start();
    watching.opened({ ...a.identity!, groups: [] });
    await announcing.announce(a.identity!, [], noTerminals, () => {});
    watching.watch();
    const sent = await send(apiProc, Hang.create({}));
    await until(
      () => apiProc.router.inFlight()[0]?.status === "running",
      "the claim",
    );

    watching.closed(a.identity!.machineId, false);
    await sleep(20);
    watching.opened({ ...a.identity!, groups: [] });
    await sleep(120);

    expect(entries(store, MachineStopped.name)).toEqual([]);
    expect(apiProc.router.inFlight()).toMatchObject([
      { commandId: sent.id, status: "running" },
    ]);
    await watching.stop();
    await announcing.stop();
    await a.stop();
  });

  test("a machine announced in the log whose socket never opens is lost", async () => {
    const store = new MemoryStore();
    const apiProc = await spawn(store, { runs: ["api"] });
    await apiProc.log.append(
      MachineStarted.create({
        machineId: "gone",
        machine: "laptop",
        groups: [],
      }),
      { origin: "test", streamId: "stelis.machine-gone", expectedVersion: 0 },
    );
    const watching = new Machines({
      log: apiProc.log,
      signals: new MemorySignals(),
      commands: () => [],
      runs: { all: () => [], fail: async () => {} },
      lostAfterMs: 30,
    });
    await watching.start();

    watching.watch();

    await until(
      () => entries(store, MachineStopped.name).length === 1,
      "the machine to be lost",
    );
    expect(
      entries(store, MachineStopped.name).map((row) => row.payload),
    ).toEqual([{ machineId: "gone", machine: "laptop", reason: "lost" }]);
    await watching.stop();
  });

  test("a machine that cannot reach the API for lostAfterMs hears it is lost, and one that reconnects sooner does not", async () => {
    const store = new MemoryStore();
    const a = await spawn(store, { runs: ["machine"], name: "a" });
    const link = new FakeLink();
    const announcing = new Machines({
      log: a.log,
      signals: new MemorySignals(),
      commands: () => [],
      runs: { all: () => [], fail: async () => {} },
      link,
      lostAfterMs: 60,
    });
    await announcing.start();
    let lost = 0;
    await announcing.announce(a.identity!, [], noTerminals, () => (lost += 1));

    link.set(false);
    await sleep(20);
    link.set(true);
    await sleep(100);
    expect(lost).toBe(0);

    link.set(false);
    await until(() => lost === 1, "the machine to hear it is lost");
    await announcing.stop();
    expect(entries(store, MachineStopped.name)).toEqual([]);
    await a.stop();
  });
});

function commandEndFor(
  row: MemoryStore["committed"][number],
  commandId: string,
): boolean {
  const envelope = { type: row.type, payload: row.payload } as Envelope;
  return commandEnd(envelope)?.commandId === commandId;
}

describe("terminals of a run on another machine", () => {
  class LocalTerminal implements TerminalHost {
    readonly inputs: string[] = [];
    readonly resizes: [number, number][] = [];
    readonly #listeners = new Set<(chunk: string) => void>();

    has(name: string): boolean {
      return name === "run-1";
    }
    scrollback(): readonly string[] {
      return ["earlier "];
    }
    subscribe(_name: string, listener: (chunk: string) => void): () => void {
      this.#listeners.add(listener);
      return () => this.#listeners.delete(listener);
    }
    attach(name: string, listener: (chunk: string) => void): () => void {
      return replayThenFollow(this, name, listener);
    }
    input(_name: string, data: string): void {
      this.inputs.push(data);
    }
    resize(_name: string, cols: number, rows: number): void {
      this.resizes.push([cols, rows]);
    }
    emit(chunk: string): void {
      for (const listener of this.#listeners) {
        listener(chunk);
      }
    }
  }

  test("attaching replays the scrollback, then live output; input and resize reach the process", async () => {
    const signals = new MemorySignals();
    const local = new LocalTerminal();
    const stopPublishing = publishTerminals(signals, local);
    const apiProc = remoteTerminals(signals, {
      terminals: () => [
        { runId: "run-1", runType: STEP_RUN_TYPE, status: "running" },
      ],
      onChange: () => () => {},
    });
    const received: string[] = [];

    expect(apiProc.has("run-1")).toBe(true);
    const detach = apiProc.attach("run-1", (chunk) => received.push(chunk));
    await until(() => received.length === 1, "the scrollback");
    await tick();
    local.emit("now");
    await until(() => received.length === 2, "live output");
    apiProc.input("run-1", "ls\r");
    apiProc.resize("run-1", 80, 24);
    await until(
      () => local.inputs.length === 1 && local.resizes.length === 1,
      "the input",
    );

    expect(received).toEqual(["earlier ", "now"]);
    expect(local.inputs).toEqual(["ls\r"]);
    expect(local.resizes).toEqual([[80, 24]]);

    detach();
    await tick();
    local.emit("after");
    await tick();
    expect(received).toEqual(["earlier ", "now"]);
    apiProc.close();
    stopPublishing();
  });

  test("a second attach gets its own scrollback and no output from before it", async () => {
    const signals = new MemorySignals();
    const local = new LocalTerminal();
    const stopPublishing = publishTerminals(signals, local);
    const apiProc = remoteTerminals(signals, {
      terminals: () => [
        { runId: "run-1", runType: STEP_RUN_TYPE, status: "running" },
      ],
      onChange: () => () => {},
    });
    const first: string[] = [];
    const second: string[] = [];

    apiProc.attach("run-1", (chunk) => first.push(chunk));
    await until(() => first.length === 1, "the first scrollback");
    await tick();
    local.emit("one ");
    apiProc.attach("run-1", (chunk) => second.push(chunk));
    await until(() => second.length === 1, "the second scrollback");
    await tick();
    local.emit("two");
    await until(() => second.length === 2, "live output");

    expect(first).toEqual(["earlier ", "one ", "two"]);
    expect(second).toEqual(["earlier ", "two"]);
    apiProc.close();
    stopPublishing();
  });

  test("an attachment resumed by its id hears live output without the scrollback again", async () => {
    const signals = new MemorySignals();
    const local = new LocalTerminal();
    const stopPublishing = publishTerminals(signals, local);
    const source = {
      terminals: () => [
        { runId: "run-1", runType: STEP_RUN_TYPE, status: "running" as const },
      ],
      onChange: () => () => {},
    };
    const before = remoteTerminals(signals, source);
    const first: string[] = [];
    const { attachId } = before.open("run-1", (chunk) => first.push(chunk));
    await until(() => first.length === 1, "the scrollback");
    before.close();

    const after = remoteTerminals(signals, source);
    const resumed: string[] = [];
    after.open("run-1", (chunk) => resumed.push(chunk), attachId);
    await tick();
    local.emit("later");
    await until(() => resumed.length === 1, "live output");

    expect(resumed).toEqual(["later"]);
    after.close();
    stopPublishing();
  });

  test("an attachment repeats on the timers it is given until it closes", async () => {
    const signals = new MemorySignals();
    const sent: unknown[] = [];
    signals.subscribe(TERMINAL_IN, (message) => sent.push(message));
    let fire: (key: string) => void = () => {};
    const set = new Map<string, Date>();
    const apiProc = remoteTerminals(
      signals,
      { terminals: () => [], onChange: () => () => {} },
      {
        timers: {
          set: (key, at) => set.set(key, at),
          clear: (key) => set.delete(key),
          at: (key) => set.get(key),
          onFire: (fired) => {
            fire = fired;
          },
        },
      },
    );

    const { attachId, close } = apiProc.open("run-1", () => {});
    expect([...set.keys()]).toEqual(["terminals:attach"]);
    set.clear();
    fire("terminals:attach");
    await tick();
    expect(sent).toEqual([
      { runId: "run-1", attach: attachId },
      { runId: "run-1", attach: attachId },
    ]);
    expect([...set.keys()]).toEqual(["terminals:attach"]);
    close();

    expect(set.size).toBe(0);
    apiProc.close();
  });
});
