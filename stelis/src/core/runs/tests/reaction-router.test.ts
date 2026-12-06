import { AsyncLocalStorage } from "node:async_hooks";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
  type Mock,
} from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { provideAsyncContext } from "../../eventsourcing/services/send-scope.js";
import {
  buildCommandRegistry,
  command,
  query,
  type CommandOutcome,
} from "../../eventsourcing/definitions/command.js";
import type { SessionEnd } from "../../sessions/definitions/session.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  ProcessManagerCancelled,
  ProcessManagerFailed,
  ProcessManagerSucceeded,
  stelisEvents,
  Started,
  RunStarted,
  StepExited,
} from "../../system/events/stelis-events.js";
import {
  ExecuteCliCommand,
  RunAgentSession,
  type StepExit,
} from "../../system/commands/stelis-commands.js";
import { commandEnd } from "../../system/projections/command-end.js";
import { STEP_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { RunBoard } from "../services/run-board.js";
import { RunService } from "../services/run-service.js";
import { cron } from "../definitions/cron.js";
import {
  defineHandler,
  defineProcessManager,
  defineRunHandler,
  processManagerNameFromOrigin,
  processManagerOrigin,
  STARTS_RUNS,
  type Execute,
  type HandlerContext,
  type HandlerDef,
  type HandlerSpec,
  type ProcessManagerContext,
  type ProcessManagerRecord,
  type StepEnding,
  type StepExecutor,
  type RunHandlerContext,
  type StepRun,
  type StepRunOptions,
} from "../definitions/reaction.js";
import { StepCancelled } from "../errors/run-errors.js";
import {
  ReactionRouter,
  type ProcessManagerInstance,
} from "../services/reaction-router.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { plainText } from "../../../shared/plain-text.js";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const PlanReady = event("PlanReady", z.object({ url: z.string() }));
const NoteAdded = event("NoteAdded", z.object({ note: z.string() }));
const RunNoted = event(
  "RunNoted",
  z.object({ runId: z.string(), note: z.string() }),
);

const Summarize = command("Summarize", z.object({ url: z.string() }));
const Report = command("Report", z.object({ url: z.string() }), {
  result: z.object({ outcome: z.enum(["done", "skipped"]) }),
});
const Implement = command("Implement", z.object({ url: z.string() }), {
  result: z.object({ outcome: z.string() }),
});
const ReadNotes = query("ReadNotes", z.object({}));
const commands = buildCommandRegistry({ Summarize, Report, Implement });

const registry = buildEventRegistry({
  ...stelisEvents,
  IssueAssigned,
  PlanReady,
  NoteAdded,
  RunNoted,
});

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  return undefined;
}

test("process manager origins round-trip and reject everything else", () => {
  expect(processManagerOrigin("issueFlow")).toBe("process-manager:issueFlow");
  expect(processManagerNameFromOrigin("process-manager:issueFlow")).toBe(
    "issueFlow",
  );
  expect(processManagerNameFromOrigin("handler:issueFlow")).toBeUndefined();
  expect(processManagerNameFromOrigin("cli")).toBeUndefined();
});

test("execute resolves with the exit code and output, or with how a step that ends on an entry ended", () => {
  const calls = (execute: Execute) => ({
    exit: execute({ command: "x" }),
    async: execute({
      command: async ({ runId }) => `run ${runId}`,
      reopen: async ({ runId }) => `resume ${runId}`,
    }),
    entry: execute({ command: "x", endOn: (entry) => NoteAdded.is(entry) }),
  });
  expectTypeOf(calls)
    .returns.toHaveProperty("exit")
    .toEqualTypeOf<
      Promise<{ runId: string; exitCode: number; output: string }>
    >();
  expectTypeOf(calls)
    .returns.toHaveProperty("async")
    .toEqualTypeOf<
      Promise<{ runId: string; exitCode: number; output: string }>
    >();
  expectTypeOf(calls)
    .returns.toHaveProperty("entry")
    .toEqualTypeOf<Promise<StepEnding>>();
});

test("a command handler sends commands and cannot execute; stelis's own run handlers can", () => {
  expectTypeOf<HandlerContext>().toHaveProperty("sendCommand");
  expectTypeOf<HandlerContext>().not.toHaveProperty("execute");
});

test("sending a stelis command resolves with its declared result", () => {
  const sent = (ctx: HandlerContext) => ({
    cli: ctx.sendCommand(ExecuteCliCommand.create({ command: "pnpm lint" })),
    session: ctx.sendCommand(
      RunAgentSession.create({ agent: "claude", prompt: "Implement it." }),
    ),
    plain: ctx.sendCommand(Summarize.create({ url: "https://issues/1" })),
  });
  expectTypeOf(sent)
    .returns.toHaveProperty("cli")
    .toEqualTypeOf<Promise<CommandOutcome<StepExit>>>();
  expectTypeOf(sent)
    .returns.toHaveProperty("session")
    .toEqualTypeOf<Promise<CommandOutcome<SessionEnd>>>();
  expectTypeOf(sent)
    .returns.toHaveProperty("plain")
    .toEqualTypeOf<Promise<CommandOutcome<Record<string, unknown>>>>();
});

test("a process manager's context sends commands and cannot append events or execute", () => {
  expectTypeOf<ProcessManagerContext>().toHaveProperty("sendCommand");
  expectTypeOf<ProcessManagerContext>().not.toHaveProperty("emit");
  expectTypeOf<ProcessManagerContext>().not.toHaveProperty("execute");
});

test("multiple triggers infer a union of payloads", () => {
  defineProcessManager({
    trigger: [IssueAssigned, NoteAdded],
    async handler(event) {
      expectTypeOf(event.payload).toEqualTypeOf<
        { url: string } | { note: string }
      >();
    },
  });
});

test("process manager definitions reject invalid concurrency and ambiguous triggers", () => {
  const spec = { trigger: IssueAssigned, async handler() {} };
  for (const limit of [0, -1, 1.5, NaN, -Infinity]) {
    expect(() =>
      defineProcessManager({ ...spec, concurrency: { limit } }),
    ).toThrow(/positive integer/);
  }
  expect(() =>
    defineProcessManager({
      ...spec,
      concurrency: { key: "issueNum" as unknown as () => string },
    }),
  ).toThrow(/key must be a function/);
  expect(() =>
    defineProcessManager({
      ...spec,
      concurrency: { limit: 2, onOverlap: "restart" },
    }),
  ).toThrow(/restart requires/);
  expect(() => defineProcessManager({ ...spec, trigger: [] })).toThrow(
    /at least one trigger/,
  );
  expect(() =>
    defineProcessManager({ ...spec, trigger: [IssueAssigned, undefined!] }),
  ).toThrow("Process manager trigger 1 is not an event or cron trigger.");
  expect(() =>
    defineProcessManager({ ...spec, trigger: [IssueAssigned, IssueAssigned] }),
  ).toThrow(/duplicate triggers/);
  for (const debounce of [-1, NaN, Infinity]) {
    expect(() => defineProcessManager({ ...spec, debounce })).toThrow(
      "Process manager debounce must be a number of milliseconds, 0 or more.",
    );
  }
});

test("handler definitions reject invalid concurrency", () => {
  const spec = { trigger: Summarize, async handler() {} };
  for (const limit of [0, -1, 1.5, NaN, -Infinity]) {
    expect(() => defineHandler({ ...spec, concurrency: { limit } })).toThrow(
      'Handler for "Summarize" concurrency.limit must be a positive integer or Infinity.',
    );
  }
  expect(() =>
    defineHandler({
      ...spec,
      concurrency: { key: "url" as unknown as () => string },
    }),
  ).toThrow(/key must be a function/);
  expect(() =>
    defineHandler({ ...spec, concurrency: { limit: 2, onOverlap: "restart" } }),
  ).toThrow(/restart requires/);
  expect(defineHandler(spec).concurrency).toEqual({
    limit: 1,
    onOverlap: "queue",
  });
});

test("a handler takes a command or a query, and a process manager events and crons", () => {
  const handler = async () => {};
  expect(
    thrown(() => defineHandler({ trigger: IssueAssigned as never, handler })),
  ).toEqual(
    new TypeError(
      'A handler triggers on event "IssueAssigned". A handler answers one command or query; ' +
        "react to events and crons with defineProcessManager.",
    ),
  );
  expect(
    thrown(() =>
      defineHandler({ trigger: cron("* * * * *") as never, handler }),
    ),
  ).toEqual(
    new TypeError(
      "A handler triggers on a cron. A handler answers one command or query; " +
        "react to events and crons with defineProcessManager.",
    ),
  );
  expect(
    thrown(() =>
      defineHandler({
        trigger: ReadNotes,
        concurrency: { limit: 1 },
        handler,
      } as never),
    ),
  ).toEqual(
    new TypeError(
      'Handler for "ReadNotes" answers a query, which takes no concurrency.',
    ),
  );
  expect(
    thrown(() =>
      defineProcessManager({ trigger: Summarize as never, handler }),
    ),
  ).toEqual(
    new TypeError(
      'Process manager triggers on command "Summarize". A process manager reacts to events and crons; ' +
        "handle a command with defineHandler.",
    ),
  );
  expect(
    thrown(() =>
      defineProcessManager({
        trigger: [IssueAssigned, ReadNotes] as never,
        handler,
      }),
    ),
  ).toEqual(
    new TypeError(
      'Process manager triggers on query "ReadNotes". A process manager reacts to events and crons; ' +
        "handle a query with defineHandler.",
    ),
  );
});

class ScriptedExecutor implements StepExecutor {
  readonly commands: string[] = [];
  readonly steps: StepRun[] = [];
  readonly outputs = new Map<string, string>();
  cancel: string | undefined;
  #counter = 0;
  private readonly deps: {
    log: EventLog;
    service: RunService;
  };

  constructor(deps: ScriptedExecutor["deps"]) {
    this.deps = deps;
  }

  async kill(): Promise<void> {}

  async run(step: StepRun, options: StepRunOptions = {}) {
    const runId = `step-${++this.#counter}`;
    this.steps.push(step);
    const command =
      typeof step.command === "function"
        ? await step.command({ runId })
        : step.command;
    this.commands.push(command);
    await this.deps.log.append(
      RunStarted.create({
        runId,
        runType: STEP_RUN_TYPE,
        tags: {
          commandId: step.commandId,
          handler: step.handler,
          command,
          cwd: step.cwd,
        },
      }),
      {
        origin: step.lineage.origin,
        runId,
        causationId: step.lineage.causationId,
        correlationId: step.lineage.correlationId,
        processManagerId: step.lineage.processManagerId,
      },
    );
    options.onStarted?.(runId);
    if (this.cancel !== undefined) {
      throw new StepCancelled(runId, { reason: this.cancel });
    }
    const outcome = await this.deps.service.waitForOutcome(runId, {
      signal: options.signal,
    });
    if (outcome.status === "timeout") {
      throw new Error("waitForOutcome timed out");
    }
    return { runId, outcome, output: this.outputs.get(runId) };
  }
}

describe("ReactionRouter", () => {
  const never = new AbortController().signal;
  let log: EventLog;
  let board: RunBoard;
  let service: RunService;
  let executor: ScriptedExecutor;
  let router: ReactionRouter;
  let warn: Mock<(message: string) => void>;

  async function until(
    predicate: () => boolean | Promise<boolean>,
    what: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await predicate()) {
        return;
      }
      await tick();
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }

  async function loggedEvents(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read()) {
      out.push(e);
    }
    return out;
  }

  const instances = (): ProcessManagerInstance[] => router.snapshot();
  const recorded = (processManagerId: string): ProcessManagerInstance =>
    instances().find((i) => i.processManagerId === processManagerId)!;
  const triggeredBy = (eventId: string): ProcessManagerInstance | undefined =>
    instances().find((i) => i.triggerEventId === eventId);
  const inFlight = (sent: Envelope) =>
    router.inFlight().find((c) => c.commandId === sent.id);

  async function startRouter(
    handlers: HandlerDef[],
    processManagers: ProcessManagerRecord = {},
    recordOutput?: (key: string, chunk: string) => void,
  ): Promise<void> {
    router = new ReactionRouter({
      log,
      processManagers,
      handlers,
      executor,
      warn,
      recordOutput,
      runs: service,
    });
    await router.start();
  }

  async function triggerIssue(
    url = "https://issues/1",
  ): Promise<ProcessManagerInstance> {
    const before = new Set(instances().map((i) => i.processManagerId));
    await log.append(IssueAssigned.create({ url }), { origin: "test" });
    await until(
      () => instances().some((i) => !before.has(i.processManagerId)),
      "an instance to spawn",
    );
    return instances().find((i) => !before.has(i.processManagerId))!;
  }

  async function send(url = "https://issues/9"): Promise<Envelope> {
    const [sent] = await log.append(Summarize.create({ url }), {
      origin: "http",
    });
    return sent!;
  }

  const ended = (sent: Envelope) => router.awaitCommand(sent, never);

  async function completeStep(
    runId: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await until(
      () => board.get(runId) !== undefined,
      `run ${runId} on the board`,
    );
    await service.succeed(runId, data);
  }

  beforeEach(async () => {
    warn = vi.fn<(message: string) => void>();
    log = new EventLog({ store: new MemoryStore(), registry, commands });
    board = new RunBoard({ log });
    await board.start();
    service = new RunService({
      log,
      runBoard: board,
      isCommandRunning: (commandId) => router.isRunning(commandId),
    });
    executor = new ScriptedExecutor({ log, service });
  });

  afterEach(async () => {
    await router?.stop();
    board.stop();
  });

  describe("a run handler", () => {
    test("gets execute in its context, and a handler made with defineHandler does not", async () => {
      const contexts: Record<string, object> = {};
      const plain = defineHandler({
        trigger: Summarize,
        handler: async (_sent, ctx) => {
          contexts["plain"] = ctx;
        },
      });
      const starting = defineRunHandler({
        trigger: Report,
        handler: async (_sent, ctx) => {
          contexts["run"] = ctx;
          return { outcome: "done" };
        },
      });
      await startRouter([plain, starting]);
      const [report] = await log.append(
        Report.create({ url: "https://issues/9" }),
        {
          origin: "http",
        },
      );
      await ended(await send());
      await ended(report!);

      expect(STARTS_RUNS in plain).toBe(false);
      expect(contexts["plain"]).not.toHaveProperty("execute");
      expect(contexts["run"]).toHaveProperty("execute", expect.any(Function));
    });

    test("runs steps in sequence, feeding one step's output into the next command", async () => {
      const seen: string[] = [];
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (sent, { execute }) => {
          const plan = await execute({
            command: ({ runId }) => `plan ${runId} ${sent.payload.url}`,
          });
          if (plan.exitCode !== 0) {
            return;
          }
          seen.push(plan.output);
          await execute({ command: `implement ${plan.output}` });
        },
      });
      await startRouter([summarize]);
      executor.outputs.set("step-1", "the plan");
      const sent = await send();

      await completeStep("step-1", { exitCode: 0 });
      await until(
        () => executor.commands.length === 2,
        "the second step to start",
      );
      await completeStep("step-2", { exitCode: 0 });

      expect((await ended(sent)).status).toBe("done");
      expect(executor.commands).toEqual([
        "plan step-1 https://issues/9",
        "implement the plan",
      ]);
      expect(seen).toEqual(["the plan"]);
    });

    test("a spec's `cwd` and `reopen` reach the executor's step run", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({
            command: "true",
            cwd: "../the-repo",
            reopen: "claude --resume abc",
          });
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      await completeStep("step-1", { exitCode: 0 });
      await ended(sent);

      expect(executor.steps[0]?.cwd).toBe("../the-repo");
      expect(executor.steps[0]?.reopen).toBe("claude --resume abc");
    });

    test("every step's start carries the command's lineage and is tagged with it", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "one" });
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      await completeStep("step-1", { exitCode: 0 });
      await ended(sent);

      expect(executor.steps[0]).toMatchObject({
        commandId: sent.id,
        handler: "Summarize",
      });
      const started = (await loggedEvents()).find((e) => RunStarted.is(e))!;
      expect(started.origin).toBe("handler:Summarize");
      expect(started.processManagerId).toBeUndefined();
      expect(started.causationId).toBe(sent.id);
      expect(started.correlationId).toBe(sent.correlationId);
      expect(started.payload).toMatchObject({
        runType: STEP_RUN_TYPE,
        tags: { commandId: sent.id, handler: "Summarize", command: "one" },
      });
    });

    test("inFlight lists a running command with its runs and drops it when it ends", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "one" });
          await execute({ command: "two" });
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      await completeStep("step-1", { exitCode: 0 });
      await until(
        () => inFlight(sent)?.runIds.length === 2,
        "the second step to start",
      );
      expect(router.inFlight()).toEqual([
        {
          commandId: sent.id,
          command: "Summarize",
          status: "running",
          startedAtPosition: sent.position,
          runIds: ["step-1", "step-2"],
        },
      ]);
      expect(router.isRunning(sent.id)).toBe(true);

      await completeStep("step-2", { exitCode: 0 });
      await ended(sent);
      await until(
        () => router.inFlight().length === 0,
        "the command to leave inFlight",
      );
      expect(router.isRunning(sent.id)).toBe(false);
      expect(router.snapshot()).toEqual([]);
    });

    test("inFlight hands out copies", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      await until(
        () => inFlight(sent)?.runIds.length === 1,
        "the step to start",
      );

      router.inFlight()[0]!.status = "queued";
      router.inFlight()[0]!.runIds.push("forged");
      expect(inFlight(sent)).toMatchObject({
        status: "running",
        runIds: ["step-1"],
      });
    });

    test("a step its handler leaves running is cancelled when the handler ends", async () => {
      let left: Promise<unknown> | undefined;
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          left = execute({ command: "forever" });
          left.catch(() => {});
          await until(
            () => board.get("step-1") !== undefined,
            "the step on the board",
          );
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      expect((await ended(sent)).status).toBe("done");
      await expect(left).rejects.toMatchObject({ name: "AbortError" });
    });

    test("a plain step resolves with its exit code and output, whatever the code", async () => {
      let resolved: unknown;
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          resolved = await execute({ command: "doomed" });
        },
      });
      await startRouter([summarize]);
      executor.outputs.set("step-1", "it broke\n");
      const sent = await send();

      await until(
        () => board.get("step-1") !== undefined,
        "the step on the board",
      );
      await service.fail("step-1", { exitCode: 2 });
      expect((await ended(sent)).status).toBe("done");

      expect(resolved).toEqual({
        runId: "step-1",
        exitCode: 2,
        output: "it broke\n",
      });
    });

    test("a step failed without an exit code resolves with code 1", async () => {
      let resolved: unknown;
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          resolved = await execute({ command: "doomed" });
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      await until(
        () => board.get("step-1") !== undefined,
        "the step on the board",
      );
      await service.fail("step-1", { reason: "Stopped by a handler." });
      await ended(sent);

      expect(resolved).toEqual({ runId: "step-1", exitCode: 1, output: "" });
    });

    test("a cancelled step rejects the await and fails the command as cancelled", async () => {
      let caught: unknown;
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          try {
            await execute({ command: "doomed" });
          } catch (err) {
            caught = err;
            throw err;
          }
        },
      });
      await startRouter([summarize]);
      executor.cancel = "stelis stopped before the step finished.";
      const sent = await send();

      expect(await ended(sent)).toMatchObject({
        status: "failed",
        reason: "stelis stopped before the step finished.",
      });
      expect(caught).toBeInstanceOf(StepCancelled);
      expect((caught as StepCancelled).runId).toBe("step-1");
      expect((caught as StepCancelled).data).toEqual({
        reason: "stelis stopped before the step finished.",
      });
      const failed = (await loggedEvents()).find((e) => CommandFailed.is(e))!;
      expect(failed.payload).toEqual({
        commandId: sent.id,
        command: "Summarize",
        reason: "stelis stopped before the step finished.",
        cancelled: true,
      });
    });

    describe("a step that ends on an entry", () => {
      const untilNoted = (entry: Envelope, { runId }: { runId: string }) =>
        NoteAdded.is(entry) && entry.payload.note === runId;

      test("finishes on the first entry the predicate accepts, and on no other", async () => {
        let finished = false;
        let resolved: unknown;
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute }) => {
            resolved = await execute({ command: "claude", endOn: untilNoted });
            finished = true;
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        await until(
          () => board.get("step-1") !== undefined,
          "the step on the board",
        );

        await log.append(NoteAdded.create({ note: "someone else" }), {
          origin: "test",
        });
        for (let i = 0; i < 10; i++) {
          await tick();
        }
        expect(finished).toBe(false);
        expect(board.get("step-1")?.status).toBe("running");

        await log.append(NoteAdded.create({ note: "step-1" }), {
          origin: "test",
        });
        expect((await ended(sent)).status).toBe("done");
        expect(finished).toBe(true);
        expect(executor.steps[0]?.endOn).toBe(untilNoted);
        const outcome = (await loggedEvents()).find(
          (e) => e.type === "stelis.RunSucceeded",
        )!;
        expect(outcome.payload).toMatchObject({
          runId: "step-1",
          data: { event: "NoteAdded", eventId: expect.any(String) },
        });
        expect(resolved).toEqual({
          status: "succeeded",
          entry: expect.objectContaining({
            type: "NoteAdded",
            payload: { note: "step-1" },
          }),
        });
        expect(warn).not.toHaveBeenCalled();
      });

      test("accepts an entry appended while the command is still being prepared", async () => {
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute, emit }) => {
            await execute({
              command: async ({ runId }) => {
                await emit(NoteAdded.create({ note: runId }));
                return "claude";
              },
              endOn: untilNoted,
            });
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        expect((await ended(sent)).status).toBe("done");
        expect(board.get("step-1")?.status).toBe("succeeded");
        expect(warn).not.toHaveBeenCalled();
      });

      test("may accept its own StepExited, deciding on the exit code", async () => {
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute }) => {
            await execute({
              command: "diff",
              endOn: (entry, { runId }) =>
                StepExited.is(entry) &&
                entry.payload.runId === runId &&
                entry.payload.exitCode <= 1,
            });
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        await until(
          () => board.get("step-1") !== undefined,
          "the step on the board",
        );

        await log.append(StepExited.create({ runId: "step-1", exitCode: 1 }), {
          origin: "test",
        });
        await ended(sent);
        expect(board.get("step-1")?.status).toBe("succeeded");
      });

      test("resolves with the exit code when the process exits first", async () => {
        let resolved: unknown = "pending";
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute }) => {
            resolved = await execute({ command: "claude", endOn: untilNoted });
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        await until(
          () => board.get("step-1") !== undefined,
          "the step on the board",
        );
        await service.fail("step-1", { exitCode: 143 });
        await ended(sent);
        expect(resolved).toEqual({ status: "failed", exitCode: 143 });
      });

      test("resolves with the reason when a handler fails the run", async () => {
        let resolved: unknown = "pending";
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute }) => {
            resolved = await execute({ command: "claude", endOn: untilNoted });
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        await until(
          () => board.get("step-1") !== undefined,
          "the step on the board",
        );
        await service.fail("step-1", { reason: "Resumed with a new prompt." });
        await ended(sent);
        expect(resolved).toEqual({
          status: "failed",
          reason: "Resumed with a new prompt.",
        });
      });

      test("stops watching once the step is over", async () => {
        const summarize = defineRunHandler({
          trigger: Summarize,
          handler: async (_sent, { execute }) => {
            await execute({ command: "claude", endOn: untilNoted });
          },
        });
        await startRouter([summarize]);
        const sent = await send();
        await completeStep("step-1", {});
        await ended(sent);

        await log.append(NoteAdded.create({ note: "step-1" }), {
          origin: "test",
        });
        for (let i = 0; i < 10; i++) {
          await tick();
        }
        expect(warn).not.toHaveBeenCalled();
      });
    });
  });

  describe("a command handler", () => {
    const urls = projection([IssueAssigned], {
      initial: (): string[] => [],
      reduce: (state, e) =>
        IssueAssigned.is(e) ? [...state, e.payload.url] : state,
    });

    test("reads state, decides and emits under the command's lineage", async () => {
      const seen: string[][] = [];
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { getState, emit }) => {
          const known = await getState(urls);
          seen.push(known);
          if (!known.includes(sent.payload.url)) {
            throw new Error("unknown issue");
          }
          await emit(PlanReady.create({ url: sent.payload.url }));
          await emit(NoteAdded.create({ note: sent.payload.url }));
        },
      });
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), {
        origin: "test",
      });
      await startRouter([summarize]);
      const sent = await send();

      await ended(sent);
      expect(seen).toEqual([["https://issues/9"]]);
      const caused = (await loggedEvents()).filter(
        (e) => e.causationId === sent.id,
      );
      expect(caused.map((e) => e.type)).toEqual([
        "PlanReady",
        "NoteAdded",
        "stelis.CommandHandled",
      ]);
      for (const e of caused) {
        expect(e.origin).toBe("handler:Summarize");
        expect(e.correlationId).toBe(sent.correlationId);
        expect(e.processManagerId).toBeUndefined();
      }
      expect(instances()).toEqual([]);
      expect(
        (await loggedEvents()).filter((e) => CommandRejected.is(e)),
      ).toEqual([]);
    });

    test("a throw before the first append records the refusal", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async () => {
          throw new Error("not on the pages");
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      await ended(sent);
      const [rejected] = (await loggedEvents()).filter((e) =>
        CommandRejected.is(e),
      );
      expect(rejected).toMatchObject({
        payload: {
          commandId: sent.id,
          command: "Summarize",
          reason: "not on the pages",
        },
        causationId: sent.id,
        correlationId: sent.correlationId,
        origin: "handler:Summarize",
      });
      expect(rejected!.processManagerId).toBeUndefined();
      expect(instances()).toEqual([]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("not on the pages"),
      );
    });

    test("a return records the command's end with its result", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          return { count: 1 };
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      await ended(sent);
      const logged = await loggedEvents();
      expect(logged.map((e) => e.type)).toEqual([
        "NoteAdded",
        "stelis.CommandHandled",
      ]);
      expect(logged[1]).toMatchObject({
        payload: {
          commandId: sent.id,
          command: "Summarize",
          result: { count: 1 },
        },
        causationId: sent.id,
        origin: "handler:Summarize",
      });
    });

    test("a throw after an append records the failure", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          throw new Error("the index is gone");
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      await ended(sent);
      const logged = await loggedEvents();
      expect(logged.map((e) => e.type)).toEqual([
        "NoteAdded",
        "stelis.CommandFailed",
      ]);
      expect(logged[1]).toMatchObject({
        payload: {
          commandId: sent.id,
          command: "Summarize",
          reason: "the index is gone",
        },
        causationId: sent.id,
      });
      expect(logged[1]!.payload).not.toHaveProperty("cancelled");
    });

    test("a throw after a step failed the command, not a refusal", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
          throw new Error("later on");
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      await completeStep("step-1", {});

      expect((await ended(sent)).status).toBe("failed");
      expect(
        (await loggedEvents()).filter((e) => CommandRejected.is(e)),
      ).toEqual([]);
    });

    test("the boot replay does not re-run a command already in history", async () => {
      const handler = vi.fn(async () => {});
      await send();
      await startRouter([defineHandler({ trigger: Summarize, handler })]);
      await tick();
      await tick();
      expect(handler).not.toHaveBeenCalled();
      expect(router.inFlight()).toEqual([]);
    });

    test("records what it logs under a header naming its command", async () => {
      const recorded: [string, string][] = [];
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { log: write }) => {
          write("summarising", { url: sent.payload.url });
        },
      });
      await startRouter([summarize], {}, (key, chunk) =>
        recorded.push([key, chunk]),
      );
      const sent = await send();

      await until(() => recorded.length === 2, "the header and the line");
      const [[key, header], [sameKey, line]] = recorded as [
        [string, string],
        [string, string],
      ];
      expect(key).toBe(sent.id);
      expect(sameKey).toBe(key);
      expect(plainText(header)).toBe(
        `[stelis] handler for Summarize (${sent.id})\n`,
      );
      expect(line).toBe('summarising {\n  "url": "https://issues/9"\n}\n');
    });

    test("ctx.getState reads the log, narrowed to the projection's types", async () => {
      const read: unknown[] = [];
      const counting = (
        ...types: (typeof PlanReady | typeof IssueAssigned)[]
      ) => projection(types, { initial: () => 0, reduce: (n) => n + 1 });
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (_sent, { getState }) => {
          read.push(await getState(counting(PlanReady, IssueAssigned)));
          read.push(await getState(counting(PlanReady)));
          read.push(await getState(counting(IssueAssigned)));
        },
      });
      await log.append(IssueAssigned.create({ url: "a" }), { origin: "test" });
      await log.append(IssueAssigned.create({ url: "b" }), { origin: "test" });
      await log.append(PlanReady.create({ url: "a" }), { origin: "test" });
      await startRouter([summarize]);
      await send("a");

      await until(() => read.length === 3, "the reads");
      expect(read).toEqual([3, 1, 2]);
    });

    test("two handlers for one command are refused", () => {
      const one = defineHandler({
        trigger: Summarize,
        handler: async () => {},
      });
      expect(
        () => new ReactionRouter({ log, handlers: [one, one], executor }),
      ).toThrow(/Command "Summarize" has two handlers/);
    });

    describe("a declared result", () => {
      async function report(): Promise<Envelope> {
        const [sent] = await log.append(Report.create({ url: "x" }), {
          origin: "http",
        });
        return sent!;
      }

      test("is recorded on CommandHandled", async () => {
        await startRouter([
          defineHandler({
            trigger: Report,
            handler: async () => ({ outcome: "skipped" }),
          }),
        ]);
        const sent = await report();

        expect(await ended(sent)).toMatchObject({
          status: "done",
          result: { outcome: "skipped" },
        });
        const handled = (await loggedEvents()).find((e) =>
          CommandHandled.is(e),
        )!;
        expect(commandEnd(handled)).toEqual({
          commandId: sent.id,
          end: { status: "done", result: { outcome: "skipped" } },
        });
      });

      test("is not recorded when the handler returns nothing", async () => {
        await startRouter([
          defineHandler({ trigger: Report, handler: async () => {} }),
        ]);
        const sent = await report();

        expect(await ended(sent)).toEqual({
          command: sent,
          status: "done",
          caused: [],
        });
        const handled = (await loggedEvents()).find((e) =>
          CommandHandled.is(e),
        )!;
        expect(handled.payload).toEqual({
          commandId: sent.id,
          command: "Report",
        });
      });

      test("that does not parse rejects the command when nothing was appended", async () => {
        await startRouter([
          defineHandler({
            trigger: Report,
            handler: async () => ({ outcome: "nope" }) as never,
          }),
        ]);
        const sent = await report();

        expect(await ended(sent)).toMatchObject({
          status: "rejected",
          reason: expect.stringMatching(
            /Handler for "Report" returned no valid result/,
          ),
        });
      });

      test("that does not parse fails the command after an append", async () => {
        await startRouter([
          defineHandler({
            trigger: Report,
            handler: async (_sent, { emit }) => {
              await emit(NoteAdded.create({ note: "x" }));
              return { outcome: "nope" } as never;
            },
          }),
        ]);
        const sent = await report();

        expect(await ended(sent)).toMatchObject({
          status: "failed",
          reason: expect.stringMatching(/no valid result/),
        });
      });
    });
  });

  describe("awaitCommand", () => {
    test("resolves `done` with what the handler appended, in log order", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          await emit(PlanReady.create({ url: sent.payload.url }));
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      const outcome = await ended(sent);
      expect(outcome.status).toBe("done");
      expect(outcome.command).toBe(sent);
      expect(outcome.caused.map((e) => e.type)).toEqual([
        "NoteAdded",
        "PlanReady",
      ]);
      expect(outcome.reason).toBeUndefined();
    });

    test("returns a read-only handler result without an instance", async () => {
      await startRouter([
        defineHandler({
          trigger: Summarize,
          handler: async () => ({ count: 3 }),
        }),
      ]);
      const sent = await send();
      await tick();
      expect(await ended(sent)).toEqual({
        command: sent,
        status: "done",
        caused: [],
        result: { count: 3 },
      });
      expect(router.snapshot()).toEqual([]);
    });

    test("resolves `rejected` with the reason and nothing caused", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async () => {
          throw new Error("still being extracted");
        },
      });
      await startRouter([summarize]);
      const sent = await send();

      expect(await ended(sent)).toEqual({
        command: sent,
        status: "rejected",
        reason: "still being extracted",
        caused: [],
      });
      expect(
        (await loggedEvents()).filter((e) => CommandRejected.is(e)),
      ).toHaveLength(1);
    });

    test("resolves `failed` when a handler throws after executing, with its step", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
          throw new Error("later on");
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      await until(() => executor.steps.length === 1, "the step to start");
      await completeStep("step-1", {});

      const outcome = await ended(sent);
      expect(outcome.status).toBe("failed");
      expect(outcome.reason).toBe("later on");
      expect(outcome.caused.map((e) => e.type)).toEqual(["stelis.RunStarted"]);
    });

    test("answers a waiter that arrives after the handler already returned", async () => {
      await startRouter([
        defineHandler({ trigger: Summarize, handler: async () => {} }),
      ]);
      const sent = await send();
      await tick();
      await tick();

      expect((await ended(sent)).status).toBe("done");
    });

    test("resolves `pending` when the signal fires first", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter([summarize]);
      const sent = await send();
      const controller = new AbortController();
      const waiting = router.awaitCommand(sent, controller.signal);
      controller.abort();

      expect(await waiting).toEqual({
        command: sent,
        status: "pending",
        caused: [],
      });
    });

    test("`handles` says whether a command settles here", async () => {
      await startRouter([
        defineHandler({ trigger: Summarize, handler: async () => {} }),
      ]);
      expect(router.handles("Summarize")).toBe(true);
      expect(router.handles("Elsewhere")).toBe(false);
    });
  });

  describe("sendCommand", () => {
    test("a handler awaits a long command that ends only after its step's end entry", async () => {
      let awaited: unknown = "waiting";
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async (sent, { sendCommand }) => {
          const outcome = await sendCommand(
            Implement.create({ url: sent.payload.url }),
          );
          awaited = { status: outcome.status, result: outcome.result };
          return { implemented: outcome.status };
        },
      });
      const implement = defineRunHandler({
        trigger: Implement,
        handler: async (_sent, { execute }) => {
          const ending = await execute({
            command: "claude",
            endOn: (entry, { runId }) =>
              RunNoted.is(entry) && entry.payload.runId === runId,
          });
          return { outcome: ending.status === "succeeded" ? "done" : "stuck" };
        },
      });
      await startRouter([summarize, implement]);
      const sent = await send();
      await until(
        () => board.get("step-1") !== undefined,
        "the step on the board",
      );

      for (let i = 0; i < 10; i++) {
        await tick();
      }
      expect(awaited).toBe("waiting");
      expect(router.inFlight().map((c) => [c.command, c.status])).toEqual([
        ["Summarize", "running"],
        ["Implement", "running"],
      ]);

      await log.append(
        RunNoted.create({ runId: "step-1", note: "turn ended" }),
        {
          origin: "test",
        },
      );
      expect(await ended(sent)).toMatchObject({
        status: "done",
        result: { implemented: "done" },
      });
      expect(awaited).toEqual({ status: "done", result: { outcome: "done" } });
      const implementCommand = (
        await Array.fromAsync(log.read({ kinds: ["command"] }))
      ).find((c) => Implement.is(c))!;
      expect(implementCommand).toMatchObject({
        origin: "handler:Summarize",
        causationId: sent.id,
        correlationId: sent.correlationId,
      });
    });

    test("a process manager's command carries its origin and instance id", async () => {
      let seen: unknown;
      const issueFlow = defineProcessManager({
        trigger: IssueAssigned,
        async handler(issue, { sendCommand }) {
          const queued = await sendCommand(Summarize.create({ url: "first" }), {
            await: false,
          });
          const outcome = await sendCommand(
            Summarize.create({ url: issue.payload.url }),
          );
          seen = {
            queuedId: queued.id,
            status: outcome.status,
            result: outcome.result,
            caused: outcome.caused.map((event) => event.type),
          };
        },
      });
      const summarize = defineHandler({
        trigger: Summarize,
        async handler(command, { emit }) {
          await emit(NoteAdded.create({ note: command.payload.url }));
          return { url: command.payload.url };
        },
      });
      await startRouter([summarize], { issueFlow });
      const instance = await triggerIssue("nested");
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the commands",
      );
      const sent = await Array.fromAsync(log.read({ kinds: ["command"] }));
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({
        type: Summarize.name,
        origin: "process-manager:issueFlow",
        causationId: instance.triggerEventId,
        processManagerId: instance.processManagerId,
      });
      const notes = (await loggedEvents()).filter(NoteAdded.is);
      expect(notes.map((event) => event.payload.note)).toEqual([
        "first",
        "nested",
      ]);
      expect(notes[1]).toMatchObject({
        causationId: sent[1]!.id,
        correlationId: sent[1]!.correlationId,
        origin: "handler:Summarize",
      });
      expect(notes[1]!.processManagerId).toBeUndefined();
      expect(seen).toEqual({
        queuedId: sent[0]!.id,
        status: "done",
        result: { url: "nested" },
        caused: [NoteAdded.name],
      });
    });

    test("returns a rejected command outcome to its caller", async () => {
      let seen: unknown;
      await startRouter(
        [
          defineHandler({
            trigger: Summarize,
            async handler() {
              throw new Error("cannot import");
            },
          }),
        ],
        {
          issueFlow: defineProcessManager({
            trigger: IssueAssigned,
            async handler(_, { sendCommand }) {
              const outcome = await sendCommand(Summarize.create({ url: "x" }));
              seen = { status: outcome.status, reason: outcome.reason };
            },
          }),
        },
      );
      const instance = await triggerIssue();
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the refusal",
      );
      expect(seen).toEqual({ status: "rejected", reason: "cannot import" });
    });

    test("returns pending when no local handler accepts a command", async () => {
      let seen: unknown;
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          async handler(_, { sendCommand }) {
            const outcome = await sendCommand(Summarize.create({ url: "x" }));
            seen = outcome.status;
          },
        }),
      });
      const instance = await triggerIssue();
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the unhandled command",
      );
      expect(seen).toBe("pending");
    });

    test("shutdown releases waits, refuses further commands and cancels the handler", async () => {
      let receiving = false;
      let settled: string | undefined;
      let refused = false;
      await startRouter(
        [
          defineHandler({
            trigger: Summarize,
            async handler(_, { signal }) {
              receiving = true;
              await new Promise<void>((resolve) =>
                signal.addEventListener("abort", () => resolve(), {
                  once: true,
                }),
              );
            },
          }),
        ],
        {
          issueFlow: defineProcessManager({
            trigger: IssueAssigned,
            async handler(_, { sendCommand }) {
              const outcome = await sendCommand(Summarize.create({ url: "x" }));
              settled = outcome.status;
              try {
                await sendCommand(Summarize.create({ url: "too late" }));
              } catch {
                refused = true;
              }
            },
          }),
        },
      );
      await triggerIssue();
      await until(() => receiving, "the command handler");
      await router.stop();
      expect(settled).toBe("pending");
      expect(refused).toBe(true);
      const sent = await Array.fromAsync(log.read({ kinds: ["command"] }));
      expect(sent).toHaveLength(1);
      const failed = (await loggedEvents()).filter((e) => CommandFailed.is(e));
      expect(failed.map((e) => e.payload)).toEqual([
        {
          commandId: sent[0]!.id,
          command: "Summarize",
          reason: "stelis stopped before the command finished.",
          cancelled: true,
        },
      ]);
    });
  });

  describe("send on a command definition", () => {
    beforeAll(() => provideAsyncContext(new AsyncLocalStorage()));
    afterAll(() => provideAsyncContext(undefined));

    const report = defineHandler({
      trigger: Report,
      handler: async () => ({ outcome: "done" as const }),
    });
    const lineageOf = (entry: Envelope) => ({
      origin: entry.origin,
      causationId: entry.causationId,
      correlationId: entry.correlationId,
      processManagerId: entry.processManagerId,
    });
    const sentCommands = () =>
      Array.fromAsync(log.read({ kinds: ["command"] }));
    const reports = async () =>
      (await sentCommands()).filter((entry) => Report.is(entry));

    test("infers the outcome from the definition, or the envelope with `await: false`", () => {
      expectTypeOf(Report.send).parameter(0).toEqualTypeOf<{ url: string }>();
      expectTypeOf(() =>
        Report.send({ url: "x" }),
      ).returns.resolves.toEqualTypeOf<
        CommandOutcome<{ outcome: "done" | "skipped" }>
      >();
      expectTypeOf(() =>
        Report.send({ url: "x" }, { await: false }),
      ).returns.resolves.toEqualTypeOf<Envelope<{ url: string }>>();
    });

    test("a handler's send records the lineage its sendCommand records", async () => {
      let outcome: CommandOutcome<{ outcome: "done" | "skipped" }> | undefined;
      let appended: Envelope<{ url: string }> | undefined;
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async ({ payload }, { sendCommand }) => {
          await sendCommand(Report.create({ url: payload.url }));
          outcome = await Report.send({ url: payload.url });
          appended = await Report.send({ url: payload.url }, { await: false });
        },
      });
      await startRouter([summarize, report]);
      const sent = await send();
      expect((await ended(sent)).status).toBe("done");

      const [viaContext, viaDefinition, unawaited] = await reports();
      expect(lineageOf(viaDefinition!)).toEqual(lineageOf(viaContext!));
      expect(lineageOf(unawaited!)).toEqual(lineageOf(viaContext!));
      expect(viaDefinition).toMatchObject({
        origin: "handler:Summarize",
        causationId: sent.id,
        correlationId: sent.correlationId,
      });
      expect(outcome).toMatchObject({
        status: "done",
        result: { outcome: "done" },
      });
      expect(appended?.id).toBe(unawaited!.id);
    });

    test("call answers with the command's result, and throws the reason of one that is rejected", async () => {
      let result: { outcome: "done" | "skipped" } | undefined;
      let thrown: unknown;
      const refuse = defineHandler({
        trigger: Implement,
        handler: async () => {
          throw new Error("Not today.");
        },
      });
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async ({ payload }) => {
          result = await Report.call({ url: payload.url });
          thrown = await Implement.call({ url: payload.url }).catch(
            (error: unknown) => error,
          );
        },
      });
      await startRouter([summarize, report, refuse]);
      const sent = await send();
      expect((await ended(sent)).status).toBe("done");

      expect(result).toEqual({ outcome: "done" });
      expect(thrown).toEqual(new Error("Not today."));
    });

    test("a process manager's send records the lineage its sendCommand records", async () => {
      const flow = defineProcessManager({
        trigger: IssueAssigned,
        handler: async ({ payload }, { sendCommand }) => {
          await sendCommand(Report.create({ url: payload.url }));
          await Report.send({ url: payload.url });
        },
      });
      await startRouter([report], { flow });
      const instance = await triggerIssue();
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the instance",
      );

      const [viaContext, viaDefinition] = await reports();
      expect(lineageOf(viaDefinition!)).toEqual(lineageOf(viaContext!));
      expect(viaDefinition).toMatchObject({
        origin: "process-manager:flow",
        processManagerId: instance.processManagerId,
        causationId: instance.triggerEventId,
      });
    });

    test("a command sent from a handler's send takes its own handler's lineage", async () => {
      const summarize = defineHandler({
        trigger: Summarize,
        handler: async ({ payload }) => {
          await Implement.send({ url: payload.url });
        },
      });
      const implement = defineHandler({
        trigger: Implement,
        handler: async ({ payload }) => {
          await Report.send({ url: payload.url });
          return { outcome: "reported" };
        },
      });
      await startRouter([summarize, implement, report]);
      const sent = await send();
      await ended(sent);

      const implementing = (await sentCommands()).find((entry) =>
        Implement.is(entry),
      )!;
      const [reported] = await reports();
      expect(reported).toMatchObject({
        origin: "handler:Implement",
        causationId: implementing.id,
        correlationId: sent.correlationId,
      });
    });

    test("concurrent handlers keep their own lineage across steps, timers and parallel sends", async () => {
      const summarize = defineRunHandler({
        trigger: Summarize,
        concurrency: { limit: 2 },
        handler: async ({ payload }, { execute }) => {
          await execute({ command: payload.url });
          await new Promise((resolve) => setTimeout(resolve, 1));
          await Promise.all([
            Report.send({ url: `${payload.url}/a` }),
            Report.send({ url: `${payload.url}/b` }),
          ]);
        },
      });
      await startRouter([summarize, report]);
      const first = await send("first");
      const second = await send("second");
      await until(() => executor.commands.length === 2, "both steps to start");
      await completeStep("step-2", { exitCode: 0 });
      await completeStep("step-1", { exitCode: 0 });
      await Promise.all([ended(first), ended(second)]);

      const causes = Object.fromEntries(
        (await reports()).map((entry) => [
          (entry.payload as { url: string }).url,
          entry.causationId,
        ]),
      );
      expect(causes).toEqual({
        "first/a": first.id,
        "first/b": first.id,
        "second/a": second.id,
        "second/b": second.id,
      });
    });

    test("throws outside a handler or process manager", () => {
      expect(() => Report.send({ url: "x" })).toThrow(
        "Report is sent only inside a command handler or process manager that stelis runs.",
      );
    });
  });

  test("stop() cancels a handler awaiting a step", async () => {
    const summarize = defineRunHandler({
      trigger: Summarize,
      handler: async (_sent, { execute }) => {
        await execute({ command: "forever" });
      },
    });
    await startRouter([summarize]);
    const sent = await send();
    await until(() => router.isRunning(sent.id), "the command to run");

    await router.stop();
    expect(router.isRunning(sent.id)).toBe(false);
    expect(router.inFlight()).toEqual([]);
    const failed = (await loggedEvents()).find((e) => CommandFailed.is(e))!;
    expect(failed.payload).toMatchObject({
      commandId: sent.id,
      cancelled: true,
    });
  });

  test("stop waits for all cleanup and drops queued work, even when one cleanup throws", async () => {
    const managerCleanup = Promise.withResolvers<void>();
    const handlerCleanup = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    let closed = 0;
    const waitForAbort = (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signals.push(signal);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    const listener = defineProcessManager({
      trigger: Started,
      async handler(_, { signal }) {
        try {
          await waitForAbort(signal);
        } finally {
          await managerCleanup.promise;
          closed++;
        }
      },
    });
    const summarize = defineHandler({
      trigger: Summarize,
      async handler(_, { signal }) {
        await waitForAbort(signal);
        await handlerCleanup.promise;
        throw new Error("cleanup failed");
      },
    });
    await startRouter([summarize], { listener });
    await log.append(
      [
        Started.create({}),
        Started.create({}),
        Summarize.create({ url: "first" }),
        Summarize.create({ url: "queued" }),
      ],
      { origin: "test" },
    );
    await until(
      () => signals.length === 2 && instances().length === 2,
      "both active runs",
    );
    expect(router.inFlight().map((c) => c.status)).toEqual([
      "running",
      "queued",
    ]);
    let stopped = false;
    const stopping = router.stop();
    void stopping.then(() => {
      stopped = true;
    });
    expect(router.stop()).toBe(stopping);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    try {
      await log.append(Started.create({}), { origin: "test" });
      await tick();
      expect(stopped).toBe(false);
      handlerCleanup.resolve();
      await tick();
      expect(stopped).toBe(false);
    } finally {
      handlerCleanup.resolve();
      managerCleanup.resolve();
      await stopping;
    }
    expect(signals).toHaveLength(2);
    expect(closed).toBe(1);
    const logged = await loggedEvents();
    expect(
      logged.filter(
        (event) =>
          ProcessManagerSucceeded.is(event) ||
          ProcessManagerFailed.is(event) ||
          CommandRejected.is(event),
      ),
    ).toHaveLength(0);
    expect(
      logged
        .filter(CommandFailed.is)
        .map(({ payload }) => [payload.reason, payload.cancelled]),
    ).toEqual([
      ["stelis stopped before the command finished.", true],
      ["stelis stopped before the command finished.", true],
    ]);
    expect(
      instances().find((instance) => instance.status !== "queued")?.status,
    ).toBe("abandoned");
  });

  test("startup process managers run for each new Started event, never for history", async () => {
    const run = vi.fn();
    const startup = defineProcessManager({
      trigger: Started,
      async handler() {
        run();
      },
    });
    await log.append(Started.create({}), { origin: "stelis" });
    await startRouter([], { startup });
    await tick();
    expect(run).not.toHaveBeenCalled();
    await log.append(Started.create({}), { origin: "stelis" });
    await until(() => run.mock.calls.length === 1, "first boot");
    await router.stop();
    await router.start();
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    await log.append(Started.create({}), { origin: "stelis" });
    await until(() => run.mock.calls.length === 2, "second boot");
  });

  describe("a process manager", () => {
    test("records its log lines under its instance id", async () => {
      const output = new Map<string, string>();
      const issueFlow = defineProcessManager({
        trigger: IssueAssigned,
        handler: async (issue, { log: write }) => {
          write("triaging", issue.payload.url);
        },
      });
      await startRouter([], { issueFlow }, (key, chunk) =>
        output.set(key, (output.get(key) ?? "") + chunk),
      );
      const instance = await triggerIssue();
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the instance",
      );

      expect(plainText(output.get(instance.processManagerId) ?? "")).toBe(
        `[stelis] process manager "issueFlow" (${instance.processManagerId})\ntriaging https://issues/1\n`,
      );
    });

    test("a finished instance records ProcessManagerSucceeded", async () => {
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: async () => {},
        }),
      });
      const instance = await triggerIssue();
      await until(
        async () =>
          (await loggedEvents()).some((e) => ProcessManagerSucceeded.is(e)),
        "the outcome",
      );

      const end = (await loggedEvents()).find((e) =>
        ProcessManagerSucceeded.is(e),
      )!;
      expect(end.payload).toEqual({
        processManagerId: instance.processManagerId,
        name: "issueFlow",
      });
      expect(end.processManagerId).toBe(instance.processManagerId);
      expect(end.origin).toBe("process-manager:issueFlow");
      expect(end.causationId).toBe(instance.triggerEventId);
      expect(commandEnd(end)).toBeUndefined();
    });

    test("a throwing instance records ProcessManagerFailed with the reason and the process stays up", async () => {
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: async () => {
            throw new Error("no branch");
          },
        }),
      });
      const instance = await triggerIssue();
      await until(
        async () =>
          (await loggedEvents()).some((e) => ProcessManagerFailed.is(e)),
        "the outcome",
      );

      const end = (await loggedEvents()).find((e) =>
        ProcessManagerFailed.is(e),
      )!;
      expect(end.payload).toEqual({
        processManagerId: instance.processManagerId,
        name: "issueFlow",
        reason: "no branch",
      });
      expect(recorded(instance.processManagerId)).toMatchObject({
        status: "failed",
        error: "no branch",
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("issueFlow"));
      await triggerIssue("https://issues/2");
    });

    test("awaitInstance resolves with the outcome, at once for a finished one", async () => {
      let release!: () => void;
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: async () => {
            await new Promise<void>((resolve) => (release = resolve));
          },
        }),
      });
      const instance = await triggerIssue();

      const waiting = router.awaitInstance(instance.processManagerId, never);
      release();
      expect(await waiting).toEqual({
        processManagerId: instance.processManagerId,
        name: "issueFlow",
        status: "succeeded",
      });
      expect(
        await router.awaitInstance(instance.processManagerId, never),
      ).toMatchObject({
        status: "succeeded",
      });
      await expect(router.awaitInstance("nope", never)).rejects.toThrow(
        /Unknown process manager instance "nope"/,
      );
    });

    test("awaitInstance resolves undefined when the signal fires first", async () => {
      const gate = Promise.withResolvers<void>();
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: () => gate.promise,
        }),
      });
      try {
        const instance = await triggerIssue();
        const controller = new AbortController();
        const waiting = router.awaitInstance(
          instance.processManagerId,
          controller.signal,
        );
        controller.abort();
        expect(await waiting).toBeUndefined();
      } finally {
        gate.resolve();
      }
    });

    test("a replay knows a finished instance from the event that ended it", async () => {
      const issueFlow = defineProcessManager({
        trigger: IssueAssigned,
        handler: async () => {},
      });
      const planFlow = defineProcessManager({
        trigger: PlanReady,
        handler: async () => {
          throw new Error("broke");
        },
      });
      await startRouter([], { issueFlow, planFlow });
      const finished = await triggerIssue();
      await log.append(PlanReady.create({ url: "x" }), { origin: "test" });
      await until(
        () =>
          instances().filter(
            (i) => i.status === "done" || i.status === "failed",
          ).length === 2,
        "both to end",
      );
      await until(
        async () =>
          (await loggedEvents()).some((e) => ProcessManagerFailed.is(e)),
        "the fail record",
      );
      const failed = instances().find((i) => i.name === "planFlow")!;
      await router.stop();

      const replayed = new ReactionRouter({
        log,
        processManagers: { issueFlow, planFlow },
        executor,
        warn,
      });
      await replayed.start();
      const again = replayed.snapshot();
      expect(
        again.find((i) => i.processManagerId === finished.processManagerId),
      ).toMatchObject({
        status: "done",
      });
      expect(
        again.find((i) => i.processManagerId === failed.processManagerId),
      ).toMatchObject({
        status: "failed",
        error: "broke",
      });
      expect(
        await replayed.awaitInstance(finished.processManagerId, never),
      ).toMatchObject({
        status: "succeeded",
      });
      await replayed.stop();
    });

    test("snapshot hands out copies", async () => {
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: async () => {},
        }),
      });
      const instance = await triggerIssue();
      await until(
        () => recorded(instance.processManagerId).status === "done",
        "the instance",
      );

      instances()[0]!.status = "failed";
      expect(recorded(instance.processManagerId).status).toBe("done");
    });

    test("boot replay marks a process manager id from history abandoned, not respawned", async () => {
      const [trigger] = await log.append(IssueAssigned.create({ url: "u" }), {
        origin: "test",
      });
      await log.append(Summarize.create({ url: "u" }), {
        origin: "process-manager:issueFlow",
        processManagerId: "pm-old",
        causationId: trigger!.id,
        correlationId: trigger!.correlationId,
      });
      await startRouter([]);

      expect(instances()).toEqual([
        {
          processManagerId: "pm-old",
          name: "issueFlow",
          status: "abandoned",
          startedAtPosition: expect.any(Number),
          triggerEventId: trigger!.id,
        },
      ]);
      expect(await router.awaitInstance("pm-old", never)).toMatchObject({
        status: "abandoned",
      });
    });
  });

  describe("where", () => {
    test("a declined trigger spawns no instance and appends nothing", async () => {
      const seen: string[] = [];
      await startRouter([], {
        picky: defineProcessManager({
          trigger: IssueAssigned,
          where: ({ payload }) => payload.url.endsWith("/2"),
          async handler(event) {
            seen.push(event.payload.url);
          },
        }),
      });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), {
        origin: "test",
      });
      const second = await triggerIssue("https://issues/2");
      await until(
        () => recorded(second.processManagerId).status === "done",
        "the accepted trigger",
      );

      expect(seen).toEqual(["https://issues/2"]);
      expect(instances()).toHaveLength(1);
      const outcomes = (await loggedEvents()).filter((e) =>
        e.type.startsWith("stelis.ProcessManager"),
      );
      expect(outcomes.map((e) => e.causationId)).toEqual([
        second.triggerEventId,
      ]);
    });

    test("a declined trigger does not count against an ignore limit", async () => {
      const gate = Promise.withResolvers<void>();
      await startRouter([], {
        picky: defineProcessManager({
          trigger: IssueAssigned,
          where: ({ payload }) => payload.url !== "skip",
          concurrency: { onOverlap: "ignore" },
          handler: () => gate.promise,
        }),
      });
      try {
        await triggerIssue();
        await log.append(IssueAssigned.create({ url: "skip" }), {
          origin: "test",
        });
        await tick();
        await tick();
        expect(instances()).toHaveLength(1);
        expect(
          (await loggedEvents()).filter((e) => e.type.startsWith("stelis.")),
        ).toEqual([]);
      } finally {
        gate.resolve();
      }
    });

    test("a throwing predicate warns and declines", async () => {
      await startRouter([], {
        broken: defineProcessManager({
          trigger: IssueAssigned,
          where: () => {
            throw new Error("bad predicate");
          },
          handler: async () => {},
        }),
      });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), {
        origin: "test",
      });
      await until(() => warn.mock.calls.length > 0, "the warning");
      expect(warn).toHaveBeenCalledWith(
        'Process manager "broken" could not judge "IssueAssigned" as a trigger: bad predicate',
      );
      expect(instances()).toEqual([]);
    });

    test("sees the union of payloads across a trigger array", () => {
      defineProcessManager({
        trigger: [IssueAssigned, NoteAdded],
        where: (event) => {
          expectTypeOf(event.payload).toEqualTypeOf<
            { url: string } | { note: string }
          >();
          return true;
        },
        handler: async () => {},
      });
    });
  });

  describe("debounce", () => {
    const debounced = (seen: string[], debounce: number) =>
      defineProcessManager({
        trigger: IssueAssigned,
        debounce,
        concurrency: { key: ({ payload }) => payload.url.split("#")[0]! },
        async handler(event) {
          seen.push(event.payload.url);
        },
      });

    test("starts one instance per key, for the last trigger of a burst", async () => {
      const seen: string[] = [];
      await startRouter([], { titles: debounced(seen, 60_000) });
      for (const url of ["a#1", "b#1", "a#2"]) {
        await log.append(IssueAssigned.create({ url }), { origin: "test" });
      }
      await tick();
      await tick();
      expect(instances()).toEqual([]);

      expect(router.flushDebounced()).toBe(true);
      await until(
        () =>
          instances().length === 2 &&
          instances().every((i) => i.status === "done"),
        "both keys to run",
      );
      expect(seen.sort()).toEqual(["a#2", "b#1"]);
      expect(router.flushDebounced()).toBe(false);
    });

    test("starts the waiting trigger once the debounce passes", async () => {
      const seen: string[] = [];
      await startRouter([], { titles: debounced(seen, 10) });
      await log.append(IssueAssigned.create({ url: "a#1" }), {
        origin: "test",
      });
      await vi.waitFor(() => expect(seen).toEqual(["a#1"]));
    });

    test("drops the waiting triggers when the router stops", async () => {
      const seen: string[] = [];
      await startRouter([], { titles: debounced(seen, 10) });
      await log.append(IssueAssigned.create({ url: "a#1" }), {
        origin: "test",
      });
      await tick();
      await router.stop();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(seen).toEqual([]);
      expect(router.flushDebounced()).toBe(false);
    });
  });

  describe("overlapping process manager triggers", () => {
    test("different triggers share a queue and retain their own lineage", async () => {
      const seen: Envelope[] = [];
      const gate = Promise.withResolvers<void>();
      await startRouter([], {
        combined: defineProcessManager({
          trigger: [IssueAssigned, NoteAdded],
          async handler(event) {
            seen.push(event);
            await gate.promise;
          },
        }),
      });
      try {
        const first = await triggerIssue();
        const [note] = await log.append(NoteAdded.create({ note: "next" }), {
          origin: "test",
        });
        await until(
          () => triggeredBy(note!.id) !== undefined,
          "the second instance",
        );
        expect(triggeredBy(note!.id)?.status).toBe("queued");
        gate.resolve();
        await until(
          () => instances().every((i) => i.status === "done"),
          "both triggers to finish",
        );
        expect(seen.map((e) => e.type)).toEqual([
          IssueAssigned.name,
          NoteAdded.name,
        ]);
        const ends = (await loggedEvents()).filter(ProcessManagerSucceeded.is);
        expect(ends.map((e) => e.causationId)).toEqual([
          first.triggerEventId,
          note!.id,
        ]);
        expect(router.definitions()[0]).toMatchObject({
          triggers: [{ name: IssueAssigned.name }, { name: NoteAdded.name }],
          concurrency: { limit: 1, onOverlap: "queue" },
        });
      } finally {
        gate.resolve();
      }
    });

    test("restart waits for cleanup and keeps only the latest pending trigger", async () => {
      const cleanup = Promise.withResolvers<void>();
      const starts: string[] = [];
      const signals: AbortSignal[] = [];
      const listener = defineProcessManager({
        trigger: [IssueAssigned, PlanReady],
        concurrency: { limit: 1, onOverlap: "restart" },
        async handler(event, { signal }) {
          starts.push(event.payload.url);
          signals.push(signal);
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
          if (event.payload.url === "first") {
            await cleanup.promise;
          }
        },
      });
      await startRouter([], { listener });
      try {
        const first = await triggerIssue("first");
        const [secondEvent] = await log.append(
          PlanReady.create({ url: "second" }),
          {
            origin: "test",
          },
        );
        await until(
          () => triggeredBy(secondEvent!.id) !== undefined,
          "the second instance",
        );
        const second = triggeredBy(secondEvent!.id)!;
        await until(() => signals[0]!.aborted, "the first listener to abort");
        const third = await triggerIssue("third");
        expect(starts).toEqual(["first"]);
        expect(recorded(second.processManagerId).status).toBe("cancelled");
        expect(recorded(third.processManagerId).status).toBe("queued");
        cleanup.resolve();
        await until(() => starts.length === 2, "replacement after cleanup");
        expect(starts).toEqual(["first", "third"]);
        expect(
          await router.awaitInstance(first.processManagerId, never),
        ).toMatchObject({
          status: "cancelled",
          reason: "Restarted by a newer trigger.",
        });
        await router.stop();
        const cancellations = (await loggedEvents()).filter(
          ProcessManagerCancelled.is,
        );
        expect(cancellations.map((e) => e.processManagerId)).toEqual([
          first.processManagerId,
        ]);
        const replay = new ReactionRouter({
          log,
          processManagers: { listener },
          executor,
          warn,
        });
        await replay.start();
        expect(
          replay.snapshot().filter((i) => i.status === "cancelled"),
        ).toHaveLength(1);
        expect(replay.has(second.processManagerId)).toBe(false);
        expect(starts).toEqual(["first", "third"]);
        await replay.stop();
      } finally {
        cleanup.resolve();
      }
    });

    test("shutdown during restart cleanup does not start the replacement", async () => {
      const cleanup = Promise.withResolvers<void>();
      const starts: string[] = [];
      await startRouter([], {
        listener: defineProcessManager({
          trigger: IssueAssigned,
          concurrency: { onOverlap: "restart" },
          async handler(event, { signal }) {
            starts.push(event.payload.url);
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
            await cleanup.promise;
          },
        }),
      });
      try {
        await triggerIssue("first");
        await triggerIssue("replacement");
        const stopping = router.stop();
        cleanup.resolve();
        await stopping;
        expect(starts).toEqual(["first"]);
      } finally {
        cleanup.resolve();
      }
    });

    test("ignore drops an overlapping trigger and leaves no instance behind", async () => {
      const gate = Promise.withResolvers<void>();
      const handler = vi.fn(async () => {
        await gate.promise;
      });
      await startRouter([], {
        busy: defineProcessManager({
          trigger: IssueAssigned,
          concurrency: { onOverlap: "ignore" },
          handler,
        }),
      });
      try {
        await triggerIssue();
        await log.append(IssueAssigned.create({ url: "ignored" }), {
          origin: "test",
        });
        await tick();
        await tick();
        expect(instances()).toHaveLength(1);
        gate.resolve();
        await until(
          () => instances().every((i) => i.status === "done"),
          "the instance to finish",
        );
        expect(handler).toHaveBeenCalledTimes(1);
        expect(
          (await loggedEvents()).filter(ProcessManagerCancelled.is),
        ).toEqual([]);
      } finally {
        gate.resolve();
      }
    });

    test("a key that throws warns and spawns nothing", async () => {
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          concurrency: {
            key: () => {
              throw new Error("no key");
            },
          },
          handler: async () => {},
        }),
      });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), {
        origin: "test",
      });
      await until(() => warn.mock.calls.length > 0, "the warning");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("no key"));
      expect(instances()).toEqual([]);
    });

    test("a queued trigger is dropped by stop() and not recorded as abandoned on the next boot", async () => {
      await startRouter([], {
        issueFlow: defineProcessManager({
          trigger: IssueAssigned,
          handler: async (_issue, { signal }) => {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          },
        }),
      });
      await triggerIssue("https://issues/1");
      const queued = await triggerIssue("https://issues/2");
      expect(recorded(queued.processManagerId).status).toBe("queued");

      await router.stop();
      await tick();

      const restarted = new ReactionRouter({ log, executor, warn });
      await restarted.start();
      expect(
        restarted
          .snapshot()
          .some((i) => i.processManagerId === queued.processManagerId),
      ).toBe(false);
      await restarted.stop();
    });
  });

  describe("handler concurrency", () => {
    const stepHandler = (
      concurrency?: HandlerSpec<typeof Summarize>["concurrency"],
    ) =>
      defineRunHandler({
        trigger: Summarize,
        concurrency,
        handler: async (_sent, { execute }) => {
          await execute({ command: "step" });
        },
      });
    const status = (sent: Envelope) => inFlight(sent)?.status ?? "ended";

    test.each(["default", "explicit", "plain"])(
      "commands of one type queue and run in order: %s limit",
      async (mode) => {
        const plain = {
          trigger: Summarize,
          handler: async (_sent: Envelope, { execute }: RunHandlerContext) => {
            await execute({ command: "step" });
          },
          [STARTS_RUNS]: true,
        };
        const handler =
          mode === "plain"
            ? (plain as unknown as HandlerDef)
            : stepHandler(mode === "explicit" ? { limit: 1 } : undefined);
        await startRouter([handler]);
        const first = await send("https://issues/1");
        const second = await send("https://issues/2");
        const third = await send("https://issues/3");
        await until(
          () => router.inFlight().length === 3,
          "all three in flight",
        );

        expect(status(first)).toBe("running");
        expect(status(second)).toBe("queued");
        expect(status(third)).toBe("queued");
        expect(executor.steps).toHaveLength(1);

        await completeStep("step-1", { exitCode: 0 });
        await ended(first);
        await until(() => status(second) === "running", "the second to start");
        expect(status(third)).toBe("queued");

        await completeStep("step-2", { exitCode: 0 });
        await ended(second);
        await until(() => status(third) === "running", "the third to start");

        await completeStep("step-3", { exitCode: 0 });
        await ended(third);
        expect(executor.steps).toHaveLength(3);
      },
    );

    test.each([2, Infinity])(
      "honors an explicit concurrency limit of %s",
      async (limit) => {
        await startRouter([stepHandler({ limit })]);
        const first = await send("https://issues/1");
        const second = await send("https://issues/2");
        const third = await send("https://issues/3");
        await until(
          () => router.inFlight().length === 3,
          "all three in flight",
        );
        expect(status(first)).toBe("running");
        expect(status(second)).toBe("running");
        expect(status(third)).toBe(limit === 2 ? "queued" : "running");

        await completeStep("step-1", { exitCode: 0 });
        await until(() => status(third) === "running", "the third to start");
        expect(status(second)).toBe("running");
        await completeStep("step-2", { exitCode: 0 });
        await completeStep("step-3", { exitCode: 0 });
        for (const sent of [first, second, third]) {
          expect((await ended(sent)).status).toBe("done");
        }
        expect(executor.steps).toHaveLength(3);
      },
    );

    test("two commands on one key run one after the other while another key runs alongside", async () => {
      await startRouter([stepHandler({ key: ({ payload }) => payload.url })]);
      const first = await send("https://issues/1");
      const other = await send("https://issues/2");
      const again = await send("https://issues/1");
      await until(() => router.inFlight().length === 3, "all three in flight");
      expect(status(first)).toBe("running");
      expect(status(other)).toBe("running");
      expect(status(again)).toBe("queued");

      await completeStep("step-2", { exitCode: 0 });
      await ended(other);
      expect(status(again)).toBe("queued");

      await completeStep("step-1", { exitCode: 0 });
      await until(() => status(again) === "running", "the queued key to start");
      expect(executor.steps.map((step) => step.commandId)).toEqual([
        first.id,
        other.id,
        again.id,
      ]);
      await completeStep("step-3", { exitCode: 0 });
      for (const sent of [first, other, again]) {
        expect((await ended(sent)).status).toBe("done");
      }
    });

    test("a key that throws rejects the command", async () => {
      const handler = vi.fn(async () => {});
      await startRouter([
        defineHandler({
          trigger: Summarize,
          concurrency: {
            key: () => {
              throw new Error("no key");
            },
          },
          handler,
        }),
      ]);
      const sent = await send();
      expect(await ended(sent)).toMatchObject({
        status: "rejected",
        reason: "Could not compute the concurrency key: no key",
      });
      expect(handler).not.toHaveBeenCalled();
      expect(router.inFlight()).toEqual([]);
    });

    test("ignore rejects an overlapping command and keeps it out of inFlight", async () => {
      const gate = Promise.withResolvers<void>();
      const handler = vi.fn(async () => {
        await gate.promise;
      });
      await startRouter([
        defineHandler({
          trigger: Summarize,
          concurrency: { onOverlap: "ignore" },
          handler,
        }),
      ]);
      try {
        const first = await send("first");
        const ignored = await send("ignored");
        expect(await ended(ignored)).toEqual({
          command: ignored,
          status: "rejected",
          reason: "Ignored because the concurrency limit was reached.",
          caused: [],
        });
        expect(router.inFlight().map((c) => c.commandId)).toEqual([first.id]);
        gate.resolve();
        expect((await ended(first)).status).toBe("done");
        expect(handler).toHaveBeenCalledTimes(1);
      } finally {
        gate.resolve();
      }
    });

    test("restart cancels the running command and its step, then runs the newer one", async () => {
      await startRouter([stepHandler({ onOverlap: "restart" })]);
      const first = await send("first");
      await until(() => executor.steps.length === 1, "first step");
      const next = await send("replacement");

      expect(await ended(first)).toMatchObject({
        status: "failed",
        reason: "Restarted by a newer trigger.",
      });
      const failed = (await loggedEvents()).find((e) => CommandFailed.is(e))!;
      expect(failed.payload).toEqual({
        commandId: first.id,
        command: "Summarize",
        reason: "Restarted by a newer trigger.",
        cancelled: true,
      });
      await until(() => executor.steps.length === 2, "replacement step");
      expect(executor.steps[1]?.commandId).toBe(next.id);
      await completeStep("step-2", { exitCode: 0 });
      expect((await ended(next)).status).toBe("done");
    });

    test("restart supersedes a queued command as cancelled", async () => {
      const cleanup = Promise.withResolvers<void>();
      await startRouter([
        defineHandler({
          trigger: Summarize,
          concurrency: { onOverlap: "restart" },
          async handler(_sent, { signal }) {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
            await cleanup.promise;
          },
        }),
      ]);
      try {
        const first = await send("first");
        const second = await send("second");
        await until(() => status(second) === "queued", "the second to queue");
        const third = await send("third");

        expect(await ended(second)).toMatchObject({
          status: "failed",
          reason: "Superseded by a newer trigger.",
        });
        cleanup.resolve();
        expect(await ended(first)).toMatchObject({
          status: "failed",
          reason: "Restarted by a newer trigger.",
        });
        await until(() => status(third) === "running", "the newest to start");
        const cancelled = (await loggedEvents())
          .filter(CommandFailed.is)
          .map(({ payload }) => [payload.commandId, payload.cancelled]);
        expect(cancelled).toEqual(
          expect.arrayContaining([
            [first.id, true],
            [second.id, true],
          ]),
        );
      } finally {
        cleanup.resolve();
      }
    });

    test("stop() ends a queued command as cancelled", async () => {
      await startRouter([stepHandler()]);
      await send("https://issues/1");
      const queued = await send("https://issues/2");
      await until(() => status(queued) === "queued", "the second to queue");

      await router.stop();
      const failed = (await loggedEvents()).filter(CommandFailed.is);
      expect(
        failed.find((e) => e.payload.commandId === queued.id)?.payload,
      ).toEqual({
        commandId: queued.id,
        command: "Summarize",
        reason: "stelis stopped before the command finished.",
        cancelled: true,
      });
    });
  });
});
