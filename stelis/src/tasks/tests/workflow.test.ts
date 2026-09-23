import { beforeEach, afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import {
  CommandRejected,
  stelisEvents,
  Started,
  TaskDispatched,
  WorkflowFailed,
  WorkflowCancelled,
  WorkflowSucceeded,
} from "../../stelisEvents.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import { buildTaskRegistry, installRuntime, uninstallRuntime } from "../runtime.js";
import { TaskBoard } from "../task-board.js";
import { TaskService } from "../task-service.js";
import { task } from "../task.js";
import { CompletionValidationError } from "../errors.js";
import {
  defineHandler,
  defineWorkflow,
  workflowNameFromOrigin,
  workflowOrigin,
  WorkflowStepFailure,
  type Execute,
  type HandlerDef,
  type StepExecutor,
  type StepRun,
  type StepRunOptions,
  type WorkflowDef,
} from "../workflow.js";
import { WorkflowRouter, type WorkflowInstance } from "../workflow-router.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const PlanReady = event("PlanReady", z.object({ url: z.string() }));
const NoteAdded = event("NoteAdded", z.object({ note: z.string() }));
const NoteFailed = event("NoteFailed", z.object({ reason: z.string() }));

const addNote = task({
  input: z.object({ note: z.string() }),
  onSuccess: NoteAdded,
  onFail: NoteFailed,
});
const tasks = { addNote };
const Summarize = command("Summarize", z.object({ url: z.string() }));
const commands = buildCommandRegistry({ Summarize });

const registry = buildEventRegistry({
  ...stelisEvents,
  IssueAssigned,
  PlanReady,
  NoteAdded,
  NoteFailed,
});
const taskRegistry = buildTaskRegistry(tasks);

test("workflow origins round-trip and reject everything else", () => {
  expect(workflowOrigin("issueFlow")).toBe("workflow:issueFlow");
  expect(workflowNameFromOrigin("workflow:issueFlow")).toBe("issueFlow");
  expect(workflowNameFromOrigin("pipeline:issueFlow")).toBeUndefined();
  expect(workflowNameFromOrigin("cli")).toBeUndefined();
});

test("execute infers the result type from the shape, or the exit code without one", () => {
  const calls = (execute: Execute) => ({
    plan: execute({ command: "x", result: { planMarkdown: z.string() } }),
    exit: execute({ command: "x" }),
    async: execute({
      command: async ({ taskId }) => `run ${taskId}`,
      reopen: async ({ taskId }) => `resume ${taskId}`,
    }),
  });
  expectTypeOf<ReturnType<typeof calls>["plan"]>().toEqualTypeOf<
    Promise<{ planMarkdown: string }>
  >();
  expectTypeOf<ReturnType<typeof calls>["exit"]>().toEqualTypeOf<Promise<{ exitCode: number }>>();
  expectTypeOf<ReturnType<typeof calls>["async"]>().toEqualTypeOf<Promise<{ exitCode: number }>>();
});

test("multiple triggers infer a union of payloads", () => {
  defineWorkflow({
    name: "typed",
    trigger: [IssueAssigned, NoteAdded],
    async handler(event) {
      expectTypeOf(event.payload).toEqualTypeOf<{ url: string } | { note: string }>();
    },
  });
});

test("workflow definitions reject invalid concurrency and ambiguous triggers", () => {
  const spec = { name: "invalid", trigger: IssueAssigned, async handler() {} };
  for (const limit of [0, -1, 1.5, NaN, -Infinity]) {
    expect(() => defineWorkflow({ ...spec, concurrency: { limit } })).toThrow(/positive integer/);
  }
  expect(() =>
    defineWorkflow({ ...spec, concurrency: { limit: 2, onOverlap: "restart" } }),
  ).toThrow(/restart requires/);
  expect(() => defineWorkflow({ ...spec, trigger: [] })).toThrow(/at least one trigger/);
  expect(() => defineWorkflow({ ...spec, trigger: [IssueAssigned, undefined!] })).toThrow(
    'Workflow "invalid" trigger 1 is not an event, command, or cron trigger.',
  );
  expect(() => defineWorkflow({ ...spec, trigger: [IssueAssigned, IssueAssigned] })).toThrow(
    /duplicate triggers/,
  );
});

test("the step task type resolves without config and is skipped by unfiltered claims", () => {
  expect(taskRegistry.taskDefOf(WORKFLOW_STEP_TASK_TYPE)).toBeDefined();
  expect(WORKFLOW_STEP_TASK_TYPE.startsWith("stelis.")).toBe(true);
});

// Dispatches like the real step host and waits on the service, so the completion
// gate and the log are real and only the PTY is gone.
class ScriptedExecutor implements StepExecutor {
  readonly commands: string[] = [];
  readonly steps: StepRun[] = [];
  #counter = 0;

  constructor(
    private readonly deps: {
      log: EventLog;
      service: TaskService;
      schemas: Map<string, z.ZodObject>;
    },
  ) {}

  async run(step: StepRun, options: StepRunOptions = {}) {
    const taskId = `step-${++this.#counter}`;
    this.steps.push(step);
    if (step.result !== undefined) this.deps.schemas.set(taskId, step.result);
    try {
      const command = typeof step.command === "function" ? step.command({ taskId }) : step.command;
      this.commands.push(command);
      await this.deps.log.append(
        TaskDispatched.create({
          taskId,
          taskType: WORKFLOW_STEP_TASK_TYPE,
          input: { workflow: step.workflow, command, cwd: step.cwd },
        }),
        {
          origin: step.lineage.origin,
          taskId,
          causationId: step.lineage.causationId,
          correlationId: step.lineage.correlationId,
          workflowId: step.lineage.workflowId,
        },
      );
      options.onDispatched?.(taskId);
      const outcome = await this.deps.service.waitForOutcome(taskId, {
        signal: options.signal,
      });
      if (outcome.status === "timeout") throw new Error("waitForOutcome timed out");
      return { taskId, outcome };
    } finally {
      this.deps.schemas.delete(taskId);
    }
  }
}

describe("WorkflowRouter", () => {
  let log: EventLog;
  let board: TaskBoard;
  let schemas: Map<string, z.ZodObject>;
  let service: TaskService;
  let executor: ScriptedExecutor;
  let router: WorkflowRouter;
  let warn: ReturnType<typeof vi.fn>;

  async function until(predicate: () => boolean | Promise<boolean>, what: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await predicate()) return;
      await tick();
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }

  async function loggedEvents(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read()) out.push(e);
    return out;
  }

  const instances = (): WorkflowInstance[] => router.snapshot();
  const recorded = (workflowId: string): WorkflowInstance =>
    instances().find((i) => i.workflowId === workflowId)!;

  async function startRouter(workflows: WorkflowDef[], handlers?: HandlerDef[]): Promise<void> {
    router = new WorkflowRouter({ log, workflows, handlers, executor, tasks, warn });
    await router.start();
  }

  async function triggerIssue(url = "https://issues/1"): Promise<WorkflowInstance> {
    const before = new Set(instances().map((i) => i.workflowId));
    await log.append(IssueAssigned.create({ url }), { origin: "test" });
    await until(() => instances().some((i) => !before.has(i.workflowId)), "an instance to spawn");
    return instances().find((i) => !before.has(i.workflowId))!;
  }

  // Folded onto the board before the service can complete it.
  async function completeStep(taskId: string, data: Record<string, unknown>): Promise<void> {
    await until(() => board.get(taskId) !== undefined, `task ${taskId} on the board`);
    await service.succeed(taskId, data);
  }

  beforeEach(async () => {
    warn = vi.fn();
    log = new EventLog({ store: new MemoryStore(), registry, commands });
    board = new TaskBoard({ log });
    await board.start();
    schemas = new Map();
    service = new TaskService({
      log,
      taskBoard: board,
      taskRegistry,
      successSchemaOf: (taskId) => schemas.get(taskId),
    });
    executor = new ScriptedExecutor({ log, service, schemas });
    installRuntime({ log, registry: taskRegistry });
  });

  afterEach(async () => {
    await router?.stop();
    board.stop();
    uninstallRuntime();
  });

  test("runs steps in sequence, feeding one result into the next command", async () => {
    const seen: string[] = [];
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (issue, { execute }) => {
        const plan = await execute({
          command: ({ taskId }) => `plan ${taskId} ${issue.payload.url}`,
          result: { planMarkdown: z.string() },
        });
        seen.push(plan.planMarkdown);
        await execute({ command: `implement ${plan.planMarkdown}` });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();

    await completeStep("step-1", { planMarkdown: "the plan" });
    await until(() => executor.commands.length === 2, "the second step to dispatch");
    await completeStep("step-2", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(executor.commands).toEqual(["plan step-1 https://issues/1", "implement the plan"]);
    expect(seen).toEqual(["the plan"]);
    expect(recorded(instance.workflowId).stepsCompleted).toBe(2);
    expect(recorded(instance.workflowId).currentStepTaskId).toBeUndefined();
  });

  test("a spec's `cwd` and `reopen` reach the executor's step run", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "true", cwd: "../the-repo", reopen: "claude --resume abc" });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await completeStep("step-1", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(executor.steps[0]?.cwd).toBe("../the-repo");
    expect(executor.steps[0]?.reopen).toBe("claude --resume abc");
  });

  test("every step dispatch carries the instance's lineage", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "one" });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await completeStep("step-1", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const dispatch = (await loggedEvents()).find((e) => TaskDispatched.is(e))!;
    const triggerEvent = (await loggedEvents()).find((e) => IssueAssigned.is(e))!;
    expect(dispatch.origin).toBe("workflow:issueFlow");
    expect(dispatch.workflowId).toBe(instance.workflowId);
    expect(dispatch.causationId).toBe(triggerEvent.id);
    expect(dispatch.correlationId).toBe(triggerEvent.correlationId);
  });

  test("a completion that fails the step's result schema is rejected at the gate", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { planMarkdown: z.string() } });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await expect(service.succeed("step-1", { planMarkdown: 42 })).rejects.toBeInstanceOf(
      CompletionValidationError,
    );
    const rejected = (await loggedEvents()).find((e) => e.type === "stelis.TaskCompletionRejected");
    expect(rejected).toBeDefined();

    // The step is untouched: a corrected completion still lands.
    await service.succeed("step-1", { planMarkdown: "fixed" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
  });

  test("the recorded outcome event holds the result fields, not the step input", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { planMarkdown: z.string() } });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await completeStep("step-1", { planMarkdown: "the plan" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const outcome = (await loggedEvents()).find((e) => e.type === "stelis.WorkflowStepSucceeded")!;
    expect(outcome.payload).toEqual({ planMarkdown: "the plan" });
  });

  test("the awaited value is the parsed result, coercions and defaults included", async () => {
    let resolved: unknown;
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        resolved = await execute({
          command: "plan",
          result: { count: z.coerce.number(), retries: z.number().default(0) },
        });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await completeStep("step-1", { count: "5" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(resolved).toEqual({ count: 5, retries: 0 });
  });

  // The step's input is bookkeeping: its `command` must not satisfy a `command`
  // the process was supposed to report.
  test("a result field is not satisfied by the step's input", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { command: z.string() } });
      },
    });
    await startRouter([flow]);
    await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await expect(service.succeed("step-1", {})).rejects.toBeInstanceOf(CompletionValidationError);
  });

  test("a failed step rejects the await with the fail data", async () => {
    let caught: unknown;
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        try {
          await execute({ command: "doomed" });
        } catch (err) {
          caught = err;
          throw err;
        }
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await service.fail("step-1", { exitCode: 2 });
    await until(() => recorded(instance.workflowId).status === "failed", "the workflow to fail");

    expect(caught).toBeInstanceOf(WorkflowStepFailure);
    expect((caught as WorkflowStepFailure).taskId).toBe("step-1");
    expect((caught as WorkflowStepFailure).data).toEqual({ exitCode: 2 });
    expect(recorded(instance.workflowId).error).toContain("step-1");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("issueFlow"));
  });

  test("a handler that throws fails its instance and the process stays up", async () => {
    const flow = defineWorkflow({
      name: "explodes",
      trigger: IssueAssigned,
      handler: async () => {
        throw new Error("handler blew up");
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();

    await until(() => recorded(instance.workflowId).status === "failed", "the instance to fail");
    expect(recorded(instance.workflowId).error).toBe("handler blew up");
  });

  describe("a command trigger", () => {
    const commandsIn = async () => {
      const out: Envelope[] = [];
      for await (const e of log.read({ kinds: ["command"] })) out.push(e);
      return out;
    };
    const rejections = async () => (await loggedEvents()).filter((e) => CommandRejected.is(e));

    async function sendSummarize(): Promise<{ command: Envelope; instance: WorkflowInstance }> {
      const before = new Set(instances().map((i) => i.workflowId));
      const [sent] = await log.append(Summarize.create({ url: "https://issues/9" }), {
        origin: "http",
      });
      await until(() => instances().some((i) => !before.has(i.workflowId)), "an instance to spawn");
      return { command: sent!, instance: instances().find((i) => !before.has(i.workflowId))! };
    }

    test("spawns the handler, whose appends are caused by the command", async () => {
      const flow = defineWorkflow({
        name: "summarize",
        trigger: Summarize,
        handler: async (sent, { emit, tasks }) => {
          await tasks.addNote({ note: sent.payload.url });
          await emit(PlanReady.create({ url: sent.payload.url }));
        },
      });
      await startRouter([flow]);
      const { command: sent, instance } = await sendSummarize();

      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );
      const mine = (await loggedEvents()).filter((e) => e.workflowId === instance.workflowId);
      expect(mine.map((e) => e.type)).toEqual([
        "stelis.TaskDispatched",
        "PlanReady",
        "stelis.WorkflowSucceeded",
      ]);
      for (const e of mine) {
        expect(e.causationId).toBe(sent.id);
        expect(e.correlationId).toBe(sent.correlationId);
      }
      expect((await commandsIn()).map((c) => c.id)).toEqual([sent.id]);
      expect(await rejections()).toEqual([]);
    });

    test("a handler failing before it appends anything records the refusal", async () => {
      const flow = defineWorkflow({
        name: "refuses",
        trigger: Summarize,
        handler: async () => {
          throw new Error("not today");
        },
      });
      await startRouter([flow]);
      const { command: sent, instance } = await sendSummarize();

      await until(async () => (await rejections()).length > 0, "the rejection to land");
      const [rejected] = await rejections();
      expect(recorded(instance.workflowId).status).toBe("failed");
      expect(rejected).toMatchObject({
        payload: { commandId: sent.id, command: "Summarize", reason: "not today" },
        causationId: sent.id,
        correlationId: sent.correlationId,
        origin: "workflow:refuses",
      });
      expect(rejected!.workflowId).toBeUndefined();
    });

    test("a handler that appended before failing is a failed instance, not a refusal", async () => {
      const flow = defineWorkflow({
        name: "halfway",
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(PlanReady.create({ url: sent.payload.url }));
          throw new Error("later on");
        },
      });
      await startRouter([flow]);
      const { instance } = await sendSummarize();

      await until(() => recorded(instance.workflowId).status === "failed", "the instance to fail");
      await tick();
      expect(await rejections()).toEqual([]);
    });

    test("the boot replay does not re-spawn a command already in history", async () => {
      const flow = defineWorkflow({
        name: "summarize",
        trigger: Summarize,
        handler: async () => {},
      });
      await log.append(Summarize.create({ url: "https://issues/9" }), { origin: "http" });
      await startRouter([flow]);
      await tick();
      await tick();
      expect(instances()).toEqual([]);
    });
  });

  describe("a handler", () => {
    const urls = (state: string[], e: Envelope) =>
      IssueAssigned.is(e) ? [...state, e.payload.url] : state;

    async function sendSummarize(url = "https://issues/9"): Promise<Envelope> {
      const [sent] = await log.append(Summarize.create({ url }), { origin: "http" });
      return sent!;
    }

    test("two handlers on one event both run", async () => {
      const seen: string[] = [];
      const first = defineHandler({
        trigger: IssueAssigned,
        handler: async (issue) => {
          seen.push(`first:${issue.payload.url}`);
        },
      });
      const second = defineHandler({
        trigger: IssueAssigned,
        handler: async (issue) => {
          seen.push(`second:${issue.payload.url}`);
        },
      });
      await startRouter([], [first, second]);
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), { origin: "test" });

      await until(() => seen.length === 2, "both handlers to run");
      expect(seen.sort()).toEqual(["first:https://issues/9", "second:https://issues/9"]);
    });

    test("an event handler that throws records no CommandRejected", async () => {
      const explodes = defineHandler({
        trigger: IssueAssigned,
        handler: async () => {
          throw new Error("no sender to answer");
        },
      });
      await startRouter([], [explodes]);
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), { origin: "test" });

      await until(
        () => warn.mock.calls.some((call) => String(call[0]).includes("no sender to answer")),
        "the failure to be warned about",
      );
      expect((await loggedEvents()).filter((e) => CommandRejected.is(e))).toEqual([]);
    });

    test("folds, decides and emits under the command's lineage, with no instance", async () => {
      const seen: string[][] = [];
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { fold, emit, tasks }) => {
          const known = await fold(urls, [] as string[]);
          seen.push(known);
          if (!known.includes(sent.payload.url)) throw new Error("unknown issue");
          await emit(PlanReady.create({ url: sent.payload.url }));
          await tasks.addNote({ note: sent.payload.url });
        },
      });
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), { origin: "test" });
      await startRouter([], [hide]);
      const sent = await sendSummarize();

      await until(async () => (await loggedEvents()).some((e) => PlanReady.is(e)), "the emit");
      await until(
        async () => (await loggedEvents()).some((e) => TaskDispatched.is(e)),
        "the dispatch",
      );
      expect(seen).toEqual([["https://issues/9"]]);
      const caused = (await loggedEvents()).filter((e) => e.causationId === sent.id);
      expect(caused.map((e) => e.type)).toEqual(["PlanReady", "stelis.TaskDispatched"]);
      for (const e of caused) {
        expect(e.origin).toBe("handler:Summarize");
        expect(e.correlationId).toBe(sent.correlationId);
        expect(e.workflowId).toBeUndefined();
      }
      expect(instances()).toEqual([]);
    });

    test("a throw before the first append records the refusal", async () => {
      const hide = defineHandler({
        trigger: Summarize,
        handler: async () => {
          throw new Error("not on the pages");
        },
      });
      await startRouter([], [hide]);
      const sent = await sendSummarize();

      await until(
        async () => (await loggedEvents()).some((e) => CommandRejected.is(e)),
        "the rejection",
      );
      const [rejected] = (await loggedEvents()).filter((e) => CommandRejected.is(e));
      expect(rejected).toMatchObject({
        payload: { commandId: sent.id, command: "Summarize", reason: "not on the pages" },
        causationId: sent.id,
        origin: "handler:Summarize",
      });
      expect(rejected!.workflowId).toBeUndefined();
      expect(instances()).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("not on the pages"));
    });

    test("runs of one handler are serialised, so a fold sees the emit before it", async () => {
      const count = defineHandler({
        trigger: Summarize,
        handler: async (_sent, { fold, emit }) => {
          const last = await fold((n: number, e) => (PlanReady.is(e) ? n + 1 : n), 0);
          await tick();
          await emit(PlanReady.create({ url: String(last + 1) }));
        },
      });
      await startRouter([], [count]);
      await Promise.all([sendSummarize(), sendSummarize(), sendSummarize()]);

      await until(
        async () => (await loggedEvents()).filter((e) => PlanReady.is(e)).length === 3,
        "three emits",
      );
      const urls = (await loggedEvents()).filter((e) => PlanReady.is(e)).map((e) => e.payload.url);
      expect(urls).toEqual(["1", "2", "3"]);
    });

    test("two handlers for one command are refused", () => {
      const one = defineHandler({ trigger: Summarize, handler: async () => {} });
      expect(
        () => new WorkflowRouter({ log, workflows: [], handlers: [one, one], executor }),
      ).toThrow(/Command "Summarize" has two handlers/);
    });
  });

  describe("awaitCommand", () => {
    const never = new AbortController().signal;

    async function send(): Promise<Envelope> {
      const [sent] = await log.append(Summarize.create({ url: "https://issues/9" }), {
        origin: "http",
      });
      return sent!;
    }

    test("resolves `done` with what the handler appended, in log order", async () => {
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit, tasks }) => {
          await tasks.addNote({ note: sent.payload.url });
          await emit(PlanReady.create({ url: sent.payload.url }));
        },
      });
      await startRouter([], [hide]);
      const sent = await send();

      const outcome = await router.awaitCommand(sent, never);
      expect(outcome.status).toBe("done");
      expect(outcome.command).toBe(sent);
      expect(outcome.caused.map((e) => e.type)).toEqual(["stelis.TaskDispatched", "PlanReady"]);
      expect(outcome.reason).toBeUndefined();
    });

    test("returns a read-only handler result without appending a workflow outcome", async () => {
      await startRouter(
        [],
        [defineHandler({ trigger: Summarize, handler: async () => ({ count: 3 }) })],
      );
      const sent = await send();
      await tick();
      expect(await router.awaitCommand(sent, never)).toEqual({
        command: sent,
        status: "done",
        caused: [],
        result: { count: 3 },
      });
      expect(router.snapshot()).toEqual([]);
    });

    test("resolves `rejected` with the reason and nothing caused", async () => {
      const hide = defineHandler({
        trigger: Summarize,
        handler: async () => {
          throw new Error("still being extracted");
        },
      });
      await startRouter([], [hide]);
      const sent = await send();

      expect(await router.awaitCommand(sent, never)).toEqual({
        command: sent,
        status: "rejected",
        reason: "still being extracted",
        caused: [],
      });
      // The refusal is in the log by the time the outcome is answered.
      expect((await loggedEvents()).filter((e) => CommandRejected.is(e))).toHaveLength(1);
    });

    test("resolves `failed` when a workflow throws after appending, with its step", async () => {
      const flow = defineWorkflow({
        name: "halfway",
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
          throw new Error("later on");
        },
      });
      await startRouter([flow]);
      const sent = await send();
      await until(() => executor.steps.length === 1, "the step to dispatch");
      await completeStep("step-1", {});

      const outcome = await router.awaitCommand(sent, never);
      expect(outcome.status).toBe("failed");
      expect(outcome.reason).toBe("later on");
      expect(outcome.caused.map((e) => e.type)).toEqual([
        "stelis.TaskDispatched",
        "stelis.WorkflowFailed",
      ]);
    });

    test("answers a waiter that arrives after the handler already returned", async () => {
      const hide = defineHandler({ trigger: Summarize, handler: async () => {} });
      await startRouter([], [hide]);
      const sent = await send();
      await tick();
      await tick();

      expect((await router.awaitCommand(sent, never)).status).toBe("done");
    });

    test("resolves `pending` when the signal fires first", async () => {
      const flow = defineWorkflow({
        name: "slow",
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter([flow]);
      const sent = await send();
      const controller = new AbortController();
      const waiting = router.awaitCommand(sent, controller.signal);
      controller.abort();

      expect(await waiting).toEqual({ command: sent, status: "pending", caused: [] });
    });

    test("`handles` says whether a command settles here", async () => {
      const hide = defineHandler({ trigger: Summarize, handler: async () => {} });
      await startRouter([], [hide]);
      expect(router.handles("Summarize")).toBe(true);
      expect(router.handles("Elsewhere")).toBe(false);
    });
  });

  test("ctx.fold folds the log, narrowed by types and kinds", async () => {
    const folded: unknown[] = [];
    const flow = defineWorkflow({
      name: "counts",
      trigger: Summarize,
      handler: async (_sent, { fold }) => {
        const count = (n: number) => n + 1;
        folded.push(await fold(count, 0));
        folded.push(await fold(count, 0, { types: [PlanReady] }));
        folded.push(await fold(count, 0, { types: ["IssueAssigned"] }));
        folded.push(await fold(count, 0, { kinds: ["command"] }));
      },
    });
    await log.append(IssueAssigned.create({ url: "a" }), { origin: "test" });
    await log.append(IssueAssigned.create({ url: "b" }), { origin: "test" });
    await log.append(PlanReady.create({ url: "a" }), { origin: "test" });
    await startRouter([flow]);
    await log.append(Summarize.create({ url: "a" }), { origin: "http" });

    await until(() => folded.length === 4, "the folds");
    expect(folded).toEqual([3, 1, 2, 1]);
  });

  test("ctx.emit and ctx.tasks stamp the workflow's origin and instance id", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (issue, { emit, tasks }) => {
        await emit(PlanReady.create({ url: issue.payload.url }));
        await tasks.addNote({ note: "hello" });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const events = await loggedEvents();
    const planReady = events.find((e) => PlanReady.is(e))!;
    expect(planReady.origin).toBe("workflow:issueFlow");
    expect(planReady.workflowId).toBe(instance.workflowId);
    const noteDispatch = events.find(
      (e) => TaskDispatched.is(e) && (e.payload as { taskType: string }).taskType === "addNote",
    )!;
    expect(noteDispatch.origin).toBe("workflow:issueFlow");
    expect(noteDispatch.workflowId).toBe(instance.workflowId);
  });

  test("context.send routes commands locally and preserves the caller's lineage", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      async handler(issue, { send }) {
        const queued = await send(Summarize.create({ url: "first" }));
        const outcome = await send(Summarize.create({ url: issue.payload.url }), { await: true });
        return {
          queuedId: queued.id,
          status: outcome.status,
          result: outcome.result,
          caused: outcome.caused.map((event) => event.type),
        };
      },
    });
    const handler = defineHandler({
      trigger: Summarize,
      async handler(command, { emit }) {
        await emit(NoteAdded.create({ note: command.payload.url }));
        return { url: command.payload.url };
      },
    });
    await startRouter([flow], [handler]);
    const instance = await triggerIssue("nested");
    await until(() => recorded(instance.workflowId).status === "done", "the nested commands");
    const commands = await Array.fromAsync(log.read({ kinds: ["command"] }));
    expect(commands).toHaveLength(2);
    expect(commands[1]).toMatchObject({
      type: Summarize.name,
      origin: "workflow:issueFlow",
      causationId: instance.triggerEventId,
      workflowId: instance.workflowId,
    });
    const notes = (await loggedEvents()).filter(NoteAdded.is);
    expect(notes.map((event) => event.payload.note)).toEqual(["first", "nested"]);
    expect(notes[1]).toMatchObject({
      causationId: commands[1].id,
      correlationId: commands[1].correlationId,
    });
    expect(recorded(instance.workflowId).result).toEqual({
      queuedId: commands[0].id,
      status: "done",
      result: { url: "nested" },
      caused: [NoteAdded.name],
    });
  });

  test("context.send returns a rejected command outcome to its caller", async () => {
    await startRouter(
      [
        defineWorkflow({
          name: "issueFlow",
          trigger: IssueAssigned,
          async handler(_, { send }) {
            const outcome = await send(Summarize.create({ url: "x" }), { await: true });
            return { status: outcome.status, reason: outcome.reason };
          },
        }),
      ],
      [
        defineHandler({
          trigger: Summarize,
          async handler() {
            throw new Error("cannot import");
          },
        }),
      ],
    );
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the refusal");
    expect(recorded(instance.workflowId).result).toEqual({
      status: "rejected",
      reason: "cannot import",
    });
  });

  test("context.send returns pending when no local handler accepts a command", async () => {
    await startRouter([
      defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        async handler(_, { send }) {
          const outcome = await send(Summarize.create({ url: "x" }), { await: true });
          return { status: outcome.status };
        },
      }),
    ]);
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the unhandled command");
    expect(recorded(instance.workflowId).result).toEqual({ status: "pending" });
  });

  test("shutdown releases context.send waits and refuses further commands", async () => {
    let receiving = false;
    let settled: string | undefined;
    let refused = false;
    await startRouter(
      [
        defineWorkflow({
          name: "issueFlow",
          trigger: IssueAssigned,
          async handler(_, { send }) {
            const outcome = await send(Summarize.create({ url: "x" }), { await: true });
            settled = outcome.status;
            try {
              await send(Summarize.create({ url: "too late" }));
            } catch {
              refused = true;
            }
          },
        }),
      ],
      [
        defineHandler({
          trigger: Summarize,
          async handler(_, { signal }) {
            receiving = true;
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          },
        }),
      ],
    );
    await triggerIssue();
    await until(() => receiving, "the command handler");
    await router.stop();
    expect(settled).toBe("pending");
    expect(refused).toBe(true);
    expect(await Array.fromAsync(log.read({ kinds: ["command"] }))).toHaveLength(1);
  });

  test("stop() aborts a handler awaiting a step", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "forever" });
      },
    });
    await startRouter([flow]);
    const instance = await triggerIssue();

    await router.stop();
    expect(recorded(instance.workflowId).status).toBe("abandoned");
    expect(router.isLive(instance.workflowId)).toBe(false);
  });

  test("stop waits for all cleanup and drops queued work, even when one cleanup throws", async () => {
    const workflowCleanup = Promise.withResolvers<void>();
    const handlerCleanup = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    const waitForAbort = (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signals.push(signal);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    const flow = defineWorkflow({
      name: "listener",
      trigger: Started,
      async handler(_, { signal, emit }) {
        try {
          await waitForAbort(signal);
        } finally {
          await workflowCleanup.promise;
          await emit(NoteAdded.create({ note: "listener closed" }));
        }
      },
    });
    const handler = defineHandler({
      trigger: Summarize,
      async handler(_, { signal }) {
        try {
          await waitForAbort(signal);
        } finally {
          await handlerCleanup.promise;
          throw new Error("cleanup failed");
        }
      },
    });
    await startRouter([flow], [handler]);
    await log.append(
      [
        Started.create({}),
        Started.create({}),
        Summarize.create({ url: "first" }),
        Summarize.create({ url: "queued" }),
      ],
      { origin: "test" },
    );
    await until(() => signals.length === 2 && instances().length === 2, "both active runs");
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
      workflowCleanup.resolve();
      await stopping;
    }
    expect(signals).toHaveLength(2);
    expect((await loggedEvents()).filter((event) => NoteAdded.is(event))).toHaveLength(1);
    expect(
      (await loggedEvents()).filter(
        (event) =>
          WorkflowSucceeded.is(event) || WorkflowFailed.is(event) || CommandRejected.is(event),
      ),
    ).toHaveLength(0);
    expect(instances().find((instance) => instance.status !== "queued")?.status).toBe("abandoned");
  });

  test("startup workflows run for each new Started event, never for history", async () => {
    const run = vi.fn();
    const flow = defineWorkflow({
      name: "startup",
      trigger: Started,
      async handler() {
        run();
      },
    });
    await log.append(Started.create({}), { origin: "stelis" });
    await startRouter([flow]);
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

  describe("durable outcomes", () => {
    const never = new AbortController().signal;

    test("a finished instance records WorkflowSucceeded with the handler's object result", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async (issue) => ({ url: issue.payload.url, planned: true }),
      });
      await startRouter([flow]);
      const instance = await triggerIssue("https://issues/3");
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );
      const recordedEnd = (await loggedEvents()).find((e) => WorkflowSucceeded.is(e))!;
      expect(recordedEnd.payload).toEqual({
        workflowId: instance.workflowId,
        name: "issueFlow",
        result: { url: "https://issues/3", planned: true },
      });
      expect(recordedEnd.workflowId).toBe(instance.workflowId);
      expect(recordedEnd.origin).toBe("workflow:issueFlow");
      expect(recorded(instance.workflowId).result).toEqual({
        url: "https://issues/3",
        planned: true,
      });
    });

    test("a non-object return leaves `result` out", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async () => {},
      });
      await startRouter([flow]);
      const instance = await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowSucceeded.is(e))!;
      expect(ended.payload).toEqual({ workflowId: instance.workflowId, name: "issueFlow" });
    });

    test("a failed instance records WorkflowFailed with the reason", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async () => {
          throw new Error("no branch");
        },
      });
      await startRouter([flow]);
      const instance = await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowFailed.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowFailed.is(e))!;
      expect(ended.payload).toEqual({
        workflowId: instance.workflowId,
        name: "issueFlow",
        reason: "no branch",
      });
    });

    test("awaitInstance resolves with the outcome, at once for a finished one", async () => {
      let release!: () => void;
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async () => {
          await new Promise<void>((resolve) => (release = resolve));
          return { ok: 1 };
        },
      });
      await startRouter([flow]);
      const instance = await triggerIssue();

      const waiting = router.awaitInstance(instance.workflowId, never);
      release();
      expect(await waiting).toEqual({
        workflowId: instance.workflowId,
        name: "issueFlow",
        status: "succeeded",
        result: { ok: 1 },
      });
      expect(await router.awaitInstance(instance.workflowId, never)).toMatchObject({
        status: "succeeded",
      });
      await expect(router.awaitInstance("nope", never)).rejects.toThrow(
        /Unknown workflow instance "nope"/,
      );
    });

    test("awaitInstance resolves undefined when the signal fires first", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async ({}, { execute }) => {
          await execute({ command: "plan" });
        },
      });
      await startRouter([flow]);
      const instance = await triggerIssue();
      const controller = new AbortController();
      const waiting = router.awaitInstance(instance.workflowId, controller.signal);
      controller.abort();
      expect(await waiting).toBeUndefined();
    });

    test("instanceFor finds the instance a command spawned, or waits for it", async () => {
      const flow = defineWorkflow({
        name: "summarizeFlow",
        trigger: Summarize,
        concurrency: { limit: 1 },
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
        },
      });
      await startRouter([flow]);
      const [first] = await log.append(Summarize.create({ url: "a" }), { origin: "test" });
      const spawned = await router.instanceFor(first!.id, never);
      expect(spawned?.triggerEventId).toBe(first!.id);
      expect(spawned?.status).toBe("running");

      // The second is over the cap, so it is queued: still an instance with an id.
      const [second] = await log.append(Summarize.create({ url: "b" }), { origin: "test" });
      const queued = await router.instanceFor(second!.id, never);
      expect(queued?.status).toBe("queued");
      expect(queued?.workflowId).not.toBe(spawned?.workflowId);
    });

    test("a replay knows a finished instance from its outcome event", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        handler: async () => ({ done: true }),
      });
      const failing = defineWorkflow({
        name: "planFlow",
        trigger: PlanReady,
        handler: async () => {
          throw new Error("broke");
        },
      });
      await startRouter([flow, failing]);
      const finished = await triggerIssue();
      await log.append(PlanReady.create({ url: "x" }), { origin: "test" });
      await until(
        () => instances().filter((i) => i.status === "done" || i.status === "failed").length === 2,
        "both to end",
      );
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowFailed.is(e)),
        "the fail record",
      );
      const failed = instances().find((i) => i.name === "planFlow")!;
      await router.stop();

      const replayed = new WorkflowRouter({
        log,
        workflows: [flow, failing],
        executor,
        tasks,
        warn,
      });
      await replayed.start();
      const again = replayed.snapshot();
      expect(again.find((i) => i.workflowId === finished.workflowId)).toMatchObject({
        status: "done",
        result: { done: true },
      });
      expect(again.find((i) => i.workflowId === failed.workflowId)).toMatchObject({
        status: "failed",
        error: "broke",
      });
      expect(await replayed.awaitInstance(finished.workflowId, never)).toMatchObject({
        status: "succeeded",
        result: { done: true },
      });
      await replayed.stop();
    });
  });

  test("snapshot hands out copies", async () => {
    const flow = defineWorkflow({
      name: "issueFlow",
      trigger: IssueAssigned,
      handler: async () => {},
    });
    await startRouter([flow]);
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    instances()[0]!.status = "failed";
    instances()[0]!.orphanedOutcomes.push({ eventId: "x", type: "y", position: 1 });
    expect(recorded(instance.workflowId).status).toBe("done");
    expect(recorded(instance.workflowId).orphanedOutcomes).toEqual([]);
  });

  test("two workflows named alike are refused", () => {
    const one = defineWorkflow({ name: "dup", trigger: IssueAssigned, handler: async () => {} });
    const two = defineWorkflow({ name: "dup", trigger: PlanReady, handler: async () => {} });
    expect(() => new WorkflowRouter({ log, workflows: [one, two], executor, warn })).toThrow(
      'Duplicate workflow name: "dup".',
    );
  });

  describe("overlapping triggers", () => {
    test("different triggers share a queue and retain their own lineage", async () => {
      const seen: Envelope[] = [];
      const gate = Promise.withResolvers<void>();
      await startRouter([
        defineWorkflow({
          name: "combined",
          trigger: [IssueAssigned, NoteAdded],
          async handler(event) {
            seen.push(event);
            await gate.promise;
          },
        }),
      ]);
      try {
        const first = await triggerIssue();
        const [note] = await log.append(NoteAdded.create({ note: "next" }), { origin: "test" });
        const next = await router.instanceFor(note.id, new AbortController().signal);
        expect(next?.status).toBe("queued");
        gate.resolve();
        await until(() => instances().every((i) => i.status === "done"), "both triggers to finish");
        expect(seen.map((e) => e.type)).toEqual([IssueAssigned.name, NoteAdded.name]);
        const ends = (await loggedEvents()).filter(WorkflowSucceeded.is);
        expect(ends.map((e) => e.causationId)).toEqual([first.triggerEventId, note.id]);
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
      const flow = defineWorkflow({
        name: "listener",
        trigger: [IssueAssigned, PlanReady],
        concurrency: { limit: 1, onOverlap: "restart" },
        async handler(event, { signal }) {
          starts.push(event.payload.url);
          signals.push(signal);
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
          if (event.payload.url === "first") await cleanup.promise;
        },
      });
      await startRouter([flow]);
      try {
        const first = await triggerIssue("first");
        const [secondEvent] = await log.append(PlanReady.create({ url: "second" }), {
          origin: "test",
        });
        const second = (await router.instanceFor(secondEvent.id, new AbortController().signal))!;
        await until(() => signals[0].aborted, "the first listener to abort");
        const third = await triggerIssue("third");
        expect(starts).toEqual(["first"]);
        expect(recorded(second.workflowId).status).toBe("cancelled");
        expect(recorded(third.workflowId).status).toBe("queued");
        cleanup.resolve();
        await until(() => starts.length === 2, "replacement after cleanup");
        expect(starts).toEqual(["first", "third"]);
        expect(
          await router.awaitInstance(first.workflowId, new AbortController().signal),
        ).toMatchObject({ status: "cancelled", reason: "Restarted by a newer trigger." });
        await router.stop();
        const cancellations = (await loggedEvents()).filter(WorkflowCancelled.is);
        expect(cancellations.map((e) => e.workflowId)).toEqual([first.workflowId]);
        const replay = new WorkflowRouter({ log, workflows: [flow], executor, warn });
        await replay.start();
        expect(replay.snapshot().filter((i) => i.status === "cancelled")).toHaveLength(1);
        expect(replay.has(second.workflowId)).toBe(false);
        expect(starts).toEqual(["first", "third"]);
        await replay.stop();
      } finally {
        cleanup.resolve();
      }
    });

    test("shutdown during restart cleanup does not start the replacement", async () => {
      const cleanup = Promise.withResolvers<void>();
      const starts: string[] = [];
      await startRouter([
        defineWorkflow({
          name: "listener",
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
      ]);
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

    test("ignore rejects an overlapping command and leaves no instance behind", async () => {
      const gate = Promise.withResolvers<void>();
      const handler = vi.fn(async () => {
        await gate.promise;
      });
      await startRouter([
        defineWorkflow({
          name: "busy",
          trigger: [IssueAssigned, Summarize],
          concurrency: { onOverlap: "ignore" },
          handler,
        }),
      ]);
      try {
        await triggerIssue();
        await log.append(IssueAssigned.create({ url: "ignored" }), { origin: "test" });
        const [command] = await log.append(Summarize.create({ url: "ignored" }), {
          origin: "test",
        });
        const result = await router.awaitCommand(command, new AbortController().signal);
        expect(result).toMatchObject({
          status: "rejected",
          reason: expect.stringContaining("concurrency limit"),
        });
        expect(await router.instanceFor(command.id, new AbortController().signal)).toBeUndefined();
        expect(instances()).toHaveLength(1);
        gate.resolve();
        await until(
          () => instances().every((i) => i.status !== "running"),
          "active instance to finish",
        );
        expect(handler).toHaveBeenCalledTimes(1);
        expect((await loggedEvents()).filter(WorkflowCancelled.is)).toEqual([]);
      } finally {
        gate.resolve();
      }
    });

    test("restart settles the interrupted command and cancels its active step", async () => {
      await startRouter([
        defineWorkflow({
          name: "replace",
          trigger: [Summarize, IssueAssigned],
          concurrency: { onOverlap: "restart" },
          async handler(_, { execute }) {
            await execute({ command: "step" });
          },
        }),
      ]);
      const [command] = await log.append(Summarize.create({ url: "first" }), { origin: "test" });
      await until(() => executor.steps.length === 1, "first step");
      const next = await triggerIssue("replacement");
      expect(await router.awaitCommand(command, new AbortController().signal)).toMatchObject({
        status: "failed",
        reason: "Restarted by a newer trigger.",
      });
      await until(() => executor.steps.length === 2, "replacement step");
      await completeStep("step-2", { exitCode: 0 });
      await until(() => recorded(next.workflowId).status === "done", "replacement completion");
    });
  });

  describe("concurrency.limit", () => {
    test.each(["default", "explicit", "plain"])(
      "further triggers queue and run in order: %s limit",
      async (mode) => {
        const spec: WorkflowDef = {
          name: "issueFlow",
          trigger: IssueAssigned,
          concurrency: mode === "explicit" ? { limit: 1 } : undefined,
          handler: async (_issue, { execute }) => {
            await execute({ command: "step" });
          },
        };
        const flow = mode === "plain" ? spec : defineWorkflow(spec);
        await startRouter([flow]);
        const first = await triggerIssue("https://issues/1");
        const second = await triggerIssue("https://issues/2");
        const third = await triggerIssue("https://issues/3");

        expect(recorded(first.workflowId).status).toBe("running");
        expect(recorded(second.workflowId).status).toBe("queued");
        expect(recorded(third.workflowId).status).toBe("queued");
        expect(executor.steps).toHaveLength(1);

        await completeStep("step-1", { exitCode: 0 });
        await until(() => recorded(first.workflowId).status === "done", "the first to finish");
        await until(() => recorded(second.workflowId).status === "running", "the second to start");
        expect(recorded(third.workflowId).status).toBe("queued");

        await completeStep("step-2", { exitCode: 0 });
        await until(() => recorded(second.workflowId).status === "done", "the second to finish");
        await until(() => recorded(third.workflowId).status === "running", "the third to start");

        await completeStep("step-3", { exitCode: 0 });
        await until(() => recorded(third.workflowId).status === "done", "the third to finish");
        expect(executor.steps).toHaveLength(3);
      },
    );

    test.each([2, Infinity])("honors an explicit concurrency limit of %s", async (limit) => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        concurrency: { limit },
        handler: async (_issue, { execute }) => {
          await execute({ command: "step" });
        },
      });
      await startRouter([flow]);
      const first = await triggerIssue("https://issues/1");
      const second = await triggerIssue("https://issues/2");
      const third = await triggerIssue("https://issues/3");
      expect(recorded(first.workflowId).status).toBe("running");
      expect(recorded(second.workflowId).status).toBe("running");
      expect(recorded(third.workflowId).status).toBe(limit === 2 ? "queued" : "running");

      await completeStep("step-1", { exitCode: 0 });
      await until(() => recorded(third.workflowId).status === "running", "the third to start");
      expect(recorded(second.workflowId).status).toBe("running");
      await completeStep("step-2", { exitCode: 0 });
      await completeStep("step-3", { exitCode: 0 });
      await until(
        () => instances().every((instance) => instance.status === "done"),
        "all instances to finish",
      );
      expect(executor.steps).toHaveLength(3);
    });

    test("a queued trigger is dropped by stop() and not recorded as abandoned on the next boot", async () => {
      const flow = defineWorkflow({
        name: "issueFlow",
        trigger: IssueAssigned,
        concurrency: { limit: 1 },
        handler: async (_issue, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter([flow]);
      await triggerIssue("https://issues/1");
      const queued = await triggerIssue("https://issues/2");
      expect(recorded(queued.workflowId).status).toBe("queued");

      await router.stop();
      await tick();

      const restarted = new WorkflowRouter({ log, workflows: [], executor, warn });
      await restarted.start();
      expect(restarted.snapshot().some((i) => i.workflowId === queued.workflowId)).toBe(false);
      await restarted.stop();
    });
  });

  describe("restart", () => {
    const OLD_WORKFLOW_ID = "w-old";

    // A previous process's in-flight instance, its step still pending.
    async function seedInFlight(): Promise<string> {
      const [triggerEvent] = await log.append(IssueAssigned.create({ url: "u" }), {
        origin: "test",
      });
      await log.append(
        TaskDispatched.create({
          taskId: "t-old",
          taskType: WORKFLOW_STEP_TASK_TYPE,
          input: { workflow: "issueFlow", command: "plan" },
        }),
        {
          origin: "workflow:issueFlow",
          taskId: "t-old",
          workflowId: OLD_WORKFLOW_ID,
          causationId: triggerEvent!.id,
          correlationId: triggerEvent!.correlationId,
        },
      );
      await until(() => board.get("t-old") !== undefined, "the seeded task to fold");
      return triggerEvent!.id;
    }

    test("boot replay marks a workflow id from history abandoned, not respawned", async () => {
      const triggerId = await seedInFlight();
      // Nothing registered for the trigger, and replay never routes anyway.
      await startRouter([]);

      const abandoned = recorded(OLD_WORKFLOW_ID);
      expect(abandoned.status).toBe("abandoned");
      expect(abandoned.name).toBe("issueFlow");
      expect(abandoned.triggerEventId).toBe(triggerId);
      expect(instances()).toHaveLength(1);
    });

    test("an outcome for an abandoned instance is recorded as orphaned", async () => {
      await seedInFlight();
      await startRouter([]);

      await service.succeed("t-old", { done: true });
      await until(
        () => recorded(OLD_WORKFLOW_ID).orphanedOutcomes.length > 0,
        "the orphaned outcome",
      );
      expect(recorded(OLD_WORKFLOW_ID).orphanedOutcomes).toEqual([
        {
          eventId: expect.any(String),
          type: "stelis.WorkflowStepSucceeded",
          position: expect.any(Number),
          taskId: "t-old",
        },
      ]);
    });
  });
});
