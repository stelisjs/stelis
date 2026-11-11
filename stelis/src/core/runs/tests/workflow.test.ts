import {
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
import { buildEventRegistry, event, type Envelope } from "../../events/event.js";
import { EventLog } from "../../events/event-log.js";
import { buildCommandRegistry, command } from "../../events/command.js";
import { projection } from "../../events/projection.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  stelisEvents,
  Started,
  RunStarted,
  StepExited,
  WorkflowFailed,
  WorkflowCancelled,
  WorkflowSucceeded,
} from "../../system/stelis-events.js";
import { commandEnd } from "../../system/command-end.js";
import { WORKFLOW_STEP_RUN_TYPE } from "../../system/stelis-runs.js";
import { RunBoard } from "../run-board.js";
import { RunService } from "../run-service.js";
import { CompletionValidationError } from "../errors.js";
import {
  defineHandler,
  defineWorkflow,
  workflowNameFromOrigin,
  workflowOrigin,
  WorkflowStepFailure,
  type Execute,
  type HandlerDef,
  type StepEnding,
  type StepExecutor,
  type StepRun,
  type StepRunOptions,
  type WorkflowDef,
  type WorkflowRecord,
} from "../workflow.js";
import { WorkflowRouter, type WorkflowInstance } from "../workflow-router.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { plainText } from "../../../shared/plain-text.js";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const PlanReady = event("PlanReady", z.object({ url: z.string() }));
const NoteAdded = event("NoteAdded", z.object({ note: z.string() }));
const RunNoted = event("RunNoted", z.object({ runId: z.string(), note: z.string() }));

const Summarize = command("Summarize", z.object({ url: z.string() }));
const commands = buildCommandRegistry({ Summarize });

const registry = buildEventRegistry({
  ...stelisEvents,
  IssueAssigned,
  PlanReady,
  NoteAdded,
  RunNoted,
});

test("workflow origins round-trip and reject everything else", () => {
  expect(workflowOrigin("issueFlow")).toBe("workflow:issueFlow");
  expect(workflowNameFromOrigin("workflow:issueFlow")).toBe("issueFlow");
  expect(workflowNameFromOrigin("pipeline:issueFlow")).toBeUndefined();
  expect(workflowNameFromOrigin("cli")).toBeUndefined();
});

test("execute infers the report from the shape, or the exit code and output without one", () => {
  const calls = (execute: Execute) => ({
    plan: execute({ command: "x", result: { planMarkdown: z.string() } }),
    exit: execute({ command: "x" }),
    async: execute({
      command: async ({ runId }) => `run ${runId}`,
      reopen: async ({ runId }) => `resume ${runId}`,
    }),
    entry: execute({ command: "x", endOn: (entry) => NoteAdded.is(entry) }),
    named: execute({ command: "x", endOn: RunNoted }),
  });
  expectTypeOf(calls)
    .returns.toHaveProperty("plan")
    .toEqualTypeOf<
      Promise<
        | ({ status: "succeeded" } & { planMarkdown: string })
        | ({ status: "failed" } & Record<string, unknown>)
      >
    >();
  const reported = async (execute: Execute) => {
    const plan = await execute({ command: "x", result: { planMarkdown: z.string() } });
    if (plan.status === "succeeded") expectTypeOf(plan.planMarkdown).toEqualTypeOf<string>();
  };
  expect(reported).toBeTypeOf("function");
  expectTypeOf(calls)
    .returns.toHaveProperty("exit")
    .toEqualTypeOf<Promise<{ runId: string; exitCode: number; output: string }>>();
  expectTypeOf(calls)
    .returns.toHaveProperty("async")
    .toEqualTypeOf<Promise<{ runId: string; exitCode: number; output: string }>>();
  expectTypeOf(calls).returns.toHaveProperty("entry").toEqualTypeOf<Promise<StepEnding>>();
  expectTypeOf(calls)
    .returns.toHaveProperty("named")
    .toEqualTypeOf<Promise<StepEnding<Envelope<{ runId: string; note: string }>>>>();
  const both = (execute: Execute) =>
    // @ts-expect-error a step reports a result or ends on an entry, not both
    execute({ command: "x", result: { planMarkdown: z.string() }, endOn: () => true });
  expect(both).toBeTypeOf("function");
});

test("multiple triggers infer a union of payloads", () => {
  defineWorkflow({
    trigger: [IssueAssigned, NoteAdded],
    async handler(event) {
      expectTypeOf(event.payload).toEqualTypeOf<{ url: string } | { note: string }>();
    },
  });
});

test("workflow definitions reject invalid concurrency and ambiguous triggers", () => {
  const spec = { trigger: IssueAssigned, async handler() {} };
  for (const limit of [0, -1, 1.5, NaN, -Infinity]) {
    expect(() => defineWorkflow({ ...spec, concurrency: { limit } })).toThrow(/positive integer/);
  }
  expect(() =>
    defineWorkflow({ ...spec, concurrency: { key: "issueNum" as unknown as () => string } }),
  ).toThrow(/key must be a function/);
  expect(() =>
    defineWorkflow({ ...spec, concurrency: { limit: 2, onOverlap: "restart" } }),
  ).toThrow(/restart requires/);
  expect(() => defineWorkflow({ ...spec, trigger: [] })).toThrow(/at least one trigger/);
  expect(() => defineWorkflow({ ...spec, trigger: [IssueAssigned, undefined!] })).toThrow(
    "Workflow trigger 1 is not an event, command, or cron trigger.",
  );
  expect(() => defineWorkflow({ ...spec, trigger: [IssueAssigned, IssueAssigned] })).toThrow(
    /duplicate triggers/,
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
    schemas: Map<string, z.ZodObject>;
  };

  constructor(deps: ScriptedExecutor["deps"]) {
    this.deps = deps;
  }

  async run(step: StepRun, options: StepRunOptions = {}) {
    const runId = `step-${++this.#counter}`;
    this.steps.push(step);
    if (step.result !== undefined) this.deps.schemas.set(runId, step.result);
    try {
      const command =
        typeof step.command === "function" ? await step.command({ runId }) : step.command;
      this.commands.push(command);
      await this.deps.log.append(
        RunStarted.create({
          runId,
          runType: WORKFLOW_STEP_RUN_TYPE,
          tags: { workflow: step.workflow, command, cwd: step.cwd },
        }),
        {
          origin: step.lineage.origin,
          runId,
          causationId: step.lineage.causationId,
          correlationId: step.lineage.correlationId,
          workflowId: step.lineage.workflowId,
        },
      );
      options.onStarted?.(runId);
      if (this.cancel !== undefined) throw new WorkflowStepFailure(runId, { reason: this.cancel });
      const outcome = await this.deps.service.waitForOutcome(runId, {
        signal: options.signal,
      });
      if (outcome.status === "timeout") throw new Error("waitForOutcome timed out");
      return { runId, outcome, output: this.outputs.get(runId) };
    } finally {
      this.deps.schemas.delete(runId);
    }
  }
}

describe("WorkflowRouter", () => {
  let log: EventLog;
  let board: RunBoard;
  let schemas: Map<string, z.ZodObject>;
  let service: RunService;
  let executor: ScriptedExecutor;
  let router: WorkflowRouter;
  let warn: Mock<(message: string) => void>;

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

  async function startRouter(
    workflows: WorkflowRecord,
    handlers?: HandlerDef[],
    recordOutput?: (runId: string, chunk: string) => void,
  ): Promise<void> {
    router = new WorkflowRouter({
      log,
      workflows,
      handlers,
      executor,
      warn,
      recordOutput,
      runs: service,
    });
    await router.start();
  }

  async function triggerIssue(url = "https://issues/1"): Promise<WorkflowInstance> {
    const before = new Set(instances().map((i) => i.workflowId));
    await log.append(IssueAssigned.create({ url }), { origin: "test" });
    await until(() => instances().some((i) => !before.has(i.workflowId)), "an instance to spawn");
    return instances().find((i) => !before.has(i.workflowId))!;
  }

  async function completeStep(runId: string, data: Record<string, unknown>): Promise<void> {
    await until(() => board.get(runId) !== undefined, `run ${runId} on the board`);
    await service.succeed(runId, data);
  }

  beforeEach(async () => {
    warn = vi.fn<(message: string) => void>();
    log = new EventLog({ store: new MemoryStore(), registry, commands });
    board = new RunBoard({ log });
    await board.start();
    schemas = new Map();
    service = new RunService({
      log,
      runBoard: board,
      successSchemaOf: (runId) => schemas.get(runId),
    });
    executor = new ScriptedExecutor({ log, service, schemas });
  });

  afterEach(async () => {
    await router?.stop();
    board.stop();
  });

  test("runs steps in sequence, feeding one result into the next command", async () => {
    const seen: string[] = [];
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (issue, { execute }) => {
        const plan = await execute({
          command: ({ runId }) => `plan ${runId} ${issue.payload.url}`,
          result: { planMarkdown: z.string() },
        });
        if (plan.status === "failed") return;
        seen.push(plan.planMarkdown);
        await execute({ command: `implement ${plan.planMarkdown}` });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();

    await completeStep("step-1", { planMarkdown: "the plan" });
    await until(() => executor.commands.length === 2, "the second step to start");
    await completeStep("step-2", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(executor.commands).toEqual(["plan step-1 https://issues/1", "implement the plan"]);
    expect(seen).toEqual(["the plan"]);
    expect(recorded(instance.workflowId).stepsCompleted).toBe(2);
    expect(recorded(instance.workflowId).currentStepRunId).toBeUndefined();
  });

  test("a spec's `cwd` and `reopen` reach the executor's step run", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "true", cwd: "../the-repo", reopen: "claude --resume abc" });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await completeStep("step-1", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(executor.steps[0]?.cwd).toBe("../the-repo");
    expect(executor.steps[0]?.reopen).toBe("claude --resume abc");
  });

  test("an instance's log lines are recorded under its workflow id", async () => {
    const output = new Map<string, string>();
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (issue, { log: write }) => {
        write("triaging", issue.payload.url);
      },
    });
    await startRouter({ issueFlow: flow }, [], (runId, chunk) =>
      output.set(runId, (output.get(runId) ?? "") + chunk),
    );
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(plainText(output.get(instance.workflowId) ?? "")).toBe(
      `[stelis] workflow "issueFlow" (${instance.workflowId})\ntriaging https://issues/1\n`,
    );
  });

  test("every step's start carries the instance's lineage", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "one" });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await completeStep("step-1", { exitCode: 0 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const started = (await loggedEvents()).find((e) => RunStarted.is(e))!;
    const triggerEvent = (await loggedEvents()).find((e) => IssueAssigned.is(e))!;
    expect(started.origin).toBe("workflow:issueFlow");
    expect(started.workflowId).toBe(instance.workflowId);
    expect(started.causationId).toBe(triggerEvent.id);
    expect(started.correlationId).toBe(triggerEvent.correlationId);
  });

  test("a completion that fails the step's result schema is rejected at the gate", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { planMarkdown: z.string() } });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await expect(service.succeed("step-1", { planMarkdown: 42 })).rejects.toBeInstanceOf(
      CompletionValidationError,
    );
    const rejected = (await loggedEvents()).find((e) => e.type === "stelis.RunCompletionRejected");
    expect(rejected).toBeDefined();

    await service.succeed("step-1", { planMarkdown: "fixed" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
  });

  test("the recorded outcome event holds the result fields, not the step tags", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { planMarkdown: z.string() } });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await completeStep("step-1", { planMarkdown: "the plan" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const outcome = (await loggedEvents()).find((e) => e.type === "stelis.WorkflowStepSucceeded")!;
    expect(outcome.payload).toEqual({ planMarkdown: "the plan" });
  });

  test("the awaited value is the parsed result, coercions and defaults included", async () => {
    let resolved: unknown;
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        resolved = await execute({
          command: "plan",
          result: { count: z.coerce.number(), retries: z.number().default(0) },
        });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await completeStep("step-1", { count: "5" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(resolved).toEqual({ status: "succeeded", count: 5, retries: 0 });
  });

  test("a result field is not satisfied by the step's tags", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "plan", result: { command: z.string() } });
      },
    });
    await startRouter({ issueFlow: flow });
    await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await expect(service.succeed("step-1", {})).rejects.toBeInstanceOf(CompletionValidationError);
  });

  test("a plain step resolves with its exit code and output, whatever the code", async () => {
    let resolved: unknown;
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        resolved = await execute({ command: "doomed" });
      },
    });
    await startRouter({ issueFlow: flow });
    executor.outputs.set("step-1", "it broke\n");
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await service.fail("step-1", { exitCode: 2 });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(resolved).toEqual({ runId: "step-1", exitCode: 2, output: "it broke\n" });
    expect(recorded(instance.workflowId).stepsCompleted).toBe(1);
  });

  test("a step failed without an exit code resolves with code 1", async () => {
    let resolved: unknown;
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        resolved = await execute({ command: "doomed" });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await service.fail("step-1", { reason: "Stopped by a handler." });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(resolved).toEqual({ runId: "step-1", exitCode: 1, output: "" });
  });

  test("a result step resolves with a reported failure", async () => {
    let resolved: unknown;
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        resolved = await execute({ command: "plan", result: { planMarkdown: z.string() } });
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();

    await until(() => board.get("step-1") !== undefined, "the step on the board");
    await service.fail("step-1", { why: "no plan" });
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    expect(resolved).toEqual({ status: "failed", why: "no plan" });
  });

  test("a cancelled step rejects the await and fails the instance", async () => {
    let caught: unknown;
    const flow = defineWorkflow({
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
    await startRouter({ issueFlow: flow });
    executor.cancel = "stelis stopped before the step finished.";
    const instance = await triggerIssue();

    await until(() => recorded(instance.workflowId).status === "failed", "the workflow to fail");

    expect(caught).toBeInstanceOf(WorkflowStepFailure);
    expect((caught as WorkflowStepFailure).runId).toBe("step-1");
    expect((caught as WorkflowStepFailure).data).toEqual({
      reason: "stelis stopped before the step finished.",
    });
    expect(recorded(instance.workflowId).error).toContain("step-1");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("issueFlow"));
  });

  test("a handler that throws fails its instance and the process stays up", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async () => {
        throw new Error("handler blew up");
      },
    });
    await startRouter({ explodes: flow });
    const instance = await triggerIssue();

    await until(() => recorded(instance.workflowId).status === "failed", "the instance to fail");
    expect(recorded(instance.workflowId).error).toBe("handler blew up");
  });

  describe("a step that ends on an entry", () => {
    const untilNoted = (entry: Envelope, { runId }: { runId: string }) =>
      NoteAdded.is(entry) && entry.payload.note === runId;

    test("finishes on the first entry the predicate accepts, and on no other", async () => {
      let finished = false;
      let resolved: unknown;
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          resolved = await execute({ command: "claude", endOn: untilNoted });
          finished = true;
        },
      });
      await startRouter({ explodes: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");

      await log.append(NoteAdded.create({ note: "someone else" }), { origin: "test" });
      for (let i = 0; i < 10; i++) await tick();
      expect(finished).toBe(false);
      expect(board.get("step-1")?.status).toBe("running");

      await log.append(NoteAdded.create({ note: "step-1" }), { origin: "test" });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(finished).toBe(true);
      expect(executor.steps[0]?.endOn).toBe(untilNoted);
      const outcome = (await loggedEvents()).find(
        (e) => e.type === "stelis.WorkflowStepSucceeded",
      )!;
      expect(outcome.payload).toMatchObject({ event: "NoteAdded", eventId: expect.any(String) });
      expect(resolved).toEqual({
        status: "succeeded",
        entry: expect.objectContaining({ type: "NoteAdded", payload: { note: "step-1" } }),
      });
      expect(warn).not.toHaveBeenCalled();
    });

    test("ends on the named entry about its run", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          await execute({ command: "claude", endOn: RunNoted });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");

      await log.append(RunNoted.create({ runId: "step-2", note: "other" }), { origin: "test" });
      for (let i = 0; i < 10; i++) await tick();
      expect(board.get("step-1")?.status).toBe("running");

      await log.append(RunNoted.create({ runId: "step-1", note: "done" }), { origin: "test" });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(board.get("step-1")?.status).toBe("succeeded");
    });

    test("ends on the named entry appended for its run", async () => {
      let resolved: unknown;
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          resolved = await execute({ command: "claude", endOn: NoteAdded });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");

      await log.append(NoteAdded.create({ note: "unowned" }), { origin: "test" });
      await log.append(NoteAdded.create({ note: "other" }), { origin: "test", runId: "step-2" });
      for (let i = 0; i < 10; i++) await tick();
      expect(board.get("step-1")?.status).toBe("running");

      await log.append(NoteAdded.create({ note: "done" }), { origin: "test", runId: "step-1" });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(resolved).toEqual({
        status: "succeeded",
        entry: expect.objectContaining({ runId: "step-1", payload: { note: "done" } }),
      });
    });

    test("accepts an entry appended while the command is still being prepared", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute, emit }) => {
          await execute({
            command: async ({ runId }) => {
              await emit(NoteAdded.create({ note: runId }));
              return "claude";
            },
            endOn: untilNoted,
          });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(board.get("step-1")?.status).toBe("succeeded");
      expect(warn).not.toHaveBeenCalled();
    });

    test("may accept its own StepExited, deciding on the exit code", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          await execute({
            command: "diff",
            endOn: (entry, { runId }) =>
              StepExited.is(entry) && entry.payload.runId === runId && entry.payload.exitCode <= 1,
          });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");

      await log.append(StepExited.create({ runId: "step-1", exitCode: 1 }), { origin: "test" });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(board.get("step-1")?.status).toBe("succeeded");
    });

    test("resolves with the exit code when the process exits first", async () => {
      let resolved: unknown = "pending";
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          resolved = await execute({ command: "claude", endOn: untilNoted });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");
      await service.fail("step-1", { exitCode: 143 });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(resolved).toEqual({ status: "failed", exitCode: 143 });
    });

    test("resolves with the reason when a handler fails the run", async () => {
      let resolved: unknown = "pending";
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          resolved = await execute({ command: "claude", endOn: untilNoted });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => board.get("step-1") !== undefined, "the step on the board");
      await service.fail("step-1", { reason: "Resumed with a new prompt." });
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      expect(resolved).toEqual({ status: "failed", reason: "Resumed with a new prompt." });
    });

    test("stops watching once the step is over", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          await execute({ command: "claude", endOn: untilNoted });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await completeStep("step-1", {});
      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

      await log.append(NoteAdded.create({ note: "step-1" }), { origin: "test" });
      for (let i = 0; i < 10; i++) await tick();
      expect(warn).not.toHaveBeenCalled();
    });

    test("cannot also report a result", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async (_issue, { execute }) => {
          await execute({
            command: "claude",
            result: { planMarkdown: z.string() },
            endOn: untilNoted,
          } as never);
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(() => recorded(instance.workflowId).status === "failed", "the instance to fail");
      expect(recorded(instance.workflowId).error).toMatch(/report a result and end on/);
      expect(executor.steps).toHaveLength(0);
    });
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
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          await emit(PlanReady.create({ url: sent.payload.url }));
        },
      });
      await startRouter({ summarize: flow });
      const { command: sent, instance } = await sendSummarize();

      await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );
      const mine = (await loggedEvents()).filter((e) => e.workflowId === instance.workflowId);
      expect(mine.map((e) => e.type)).toEqual([
        "NoteAdded",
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
        trigger: Summarize,
        handler: async () => {
          throw new Error("not today");
        },
      });
      await startRouter({ refuses: flow });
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
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(PlanReady.create({ url: sent.payload.url }));
          throw new Error("later on");
        },
      });
      await startRouter({ halfway: flow });
      const { instance } = await sendSummarize();

      await until(() => recorded(instance.workflowId).status === "failed", "the instance to fail");
      await tick();
      expect(await rejections()).toEqual([]);
    });

    test("the boot replay does not re-spawn a command already in history", async () => {
      const flow = defineWorkflow({
        trigger: Summarize,
        handler: async () => {},
      });
      await log.append(Summarize.create({ url: "https://issues/9" }), { origin: "http" });
      await startRouter({ summarize: flow });
      await tick();
      await tick();
      expect(instances()).toEqual([]);
    });
  });

  describe("a handler", () => {
    const urls = projection([IssueAssigned], {
      initial: (): string[] => [],
      reduce: (state, e) => (IssueAssigned.is(e) ? [...state, e.payload.url] : state),
    });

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
      await startRouter({}, [first, second]);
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
      await startRouter({}, [explodes]);
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), { origin: "test" });

      await until(
        () => warn.mock.calls.some((call) => String(call[0]).includes("no sender to answer")),
        "the failure to be warned about",
      );
      expect((await loggedEvents()).filter((e) => CommandRejected.is(e))).toEqual([]);
    });

    test("reads state, decides and emits under the command's lineage, with no instance", async () => {
      const seen: string[][] = [];
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { getState, emit }) => {
          const known = await getState(urls);
          seen.push(known);
          if (!known.includes(sent.payload.url)) throw new Error("unknown issue");
          await emit(PlanReady.create({ url: sent.payload.url }));
          await emit(NoteAdded.create({ note: sent.payload.url }));
        },
      });
      await log.append(IssueAssigned.create({ url: "https://issues/9" }), { origin: "test" });
      await startRouter({}, [hide]);
      const sent = await sendSummarize();

      await until(async () => (await loggedEvents()).some((e) => PlanReady.is(e)), "the emit");
      await until(async () => (await loggedEvents()).some((e) => CommandHandled.is(e)), "the end");
      expect(seen).toEqual([["https://issues/9"]]);
      const caused = (await loggedEvents()).filter((e) => e.causationId === sent.id);
      expect(caused.map((e) => e.type)).toEqual([
        "PlanReady",
        "NoteAdded",
        "stelis.CommandHandled",
      ]);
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
      await startRouter({}, [hide]);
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

    test("a return records the command's end with its result", async () => {
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          return { count: 1 };
        },
      });
      await startRouter({}, [hide]);
      const sent = await sendSummarize();

      await until(async () => (await loggedEvents()).some((e) => CommandHandled.is(e)), "the end");
      const logged = await loggedEvents();
      expect(logged.map((e) => e.type)).toEqual(["NoteAdded", "stelis.CommandHandled"]);
      expect(logged[1]).toMatchObject({
        payload: { commandId: sent.id, command: "Summarize", result: { count: 1 } },
        causationId: sent.id,
        origin: "handler:Summarize",
      });
    });

    test("a throw after an append records the failure", async () => {
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          throw new Error("the index is gone");
        },
      });
      await startRouter({}, [hide]);
      const sent = await sendSummarize();

      await until(async () => (await loggedEvents()).some((e) => CommandFailed.is(e)), "the end");
      const logged = await loggedEvents();
      expect(logged.map((e) => e.type)).toEqual(["NoteAdded", "stelis.CommandFailed"]);
      expect(logged[1]).toMatchObject({
        payload: { commandId: sent.id, command: "Summarize", reason: "the index is gone" },
        causationId: sent.id,
      });
    });

    test("runs of one handler are serialised, so a read sees the emit before it", async () => {
      const planned = projection([PlanReady], {
        initial: () => 0,
        reduce: (n) => n + 1,
      });
      const count = defineHandler({
        trigger: Summarize,
        handler: async (_sent, { getState, emit }) => {
          const last = await getState(planned);
          await tick();
          await emit(PlanReady.create({ url: String(last + 1) }));
        },
      });
      await startRouter({}, [count]);
      await Promise.all([sendSummarize(), sendSummarize(), sendSummarize()]);

      await until(
        async () => (await loggedEvents()).filter((e) => PlanReady.is(e)).length === 3,
        "three emits",
      );
      const urls = (await loggedEvents()).filter((e) => PlanReady.is(e)).map((e) => e.payload.url);
      expect(urls).toEqual(["1", "2", "3"]);
    });

    test("records what it logs under a header naming its trigger", async () => {
      const recorded: [string, string][] = [];
      const hide = defineHandler({
        trigger: Summarize,
        handler: async (sent, { log: write }) => {
          write("summarising", { url: sent.payload.url });
        },
      });
      await startRouter({}, [hide], (runId, chunk) => recorded.push([runId, chunk]));
      const sent = await sendSummarize();

      await until(() => recorded.length === 2, "the header and the line");
      const [[key, header], [sameKey, line]] = recorded as [[string, string], [string, string]];
      expect(sameKey).toBe(key);
      expect(plainText(header)).toBe(`[stelis] handler for command Summarize (${sent.id})\n`);
      expect(line).toBe('summarising {\n  "url": "https://issues/9"\n}\n');
    });

    test("two handlers for one command are refused", () => {
      const one = defineHandler({ trigger: Summarize, handler: async () => {} });
      expect(
        () => new WorkflowRouter({ log, workflows: {}, handlers: [one, one], executor }),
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
        handler: async (sent, { emit }) => {
          await emit(NoteAdded.create({ note: sent.payload.url }));
          await emit(PlanReady.create({ url: sent.payload.url }));
        },
      });
      await startRouter({}, [hide]);
      const sent = await send();

      const outcome = await router.awaitCommand(sent, never);
      expect(outcome.status).toBe("done");
      expect(outcome.command).toBe(sent);
      expect(outcome.caused.map((e) => e.type)).toEqual(["NoteAdded", "PlanReady"]);
      expect(outcome.reason).toBeUndefined();
    });

    test("returns a read-only handler result without appending a workflow outcome", async () => {
      await startRouter({}, [
        defineHandler({ trigger: Summarize, handler: async () => ({ count: 3 }) }),
      ]);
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
      await startRouter({}, [hide]);
      const sent = await send();

      expect(await router.awaitCommand(sent, never)).toEqual({
        command: sent,
        status: "rejected",
        reason: "still being extracted",
        caused: [],
      });
      expect((await loggedEvents()).filter((e) => CommandRejected.is(e))).toHaveLength(1);
    });

    test("resolves `failed` when a workflow throws after appending, with its step", async () => {
      const flow = defineWorkflow({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
          throw new Error("later on");
        },
      });
      await startRouter({ halfway: flow });
      const sent = await send();
      await until(() => executor.steps.length === 1, "the step to start");
      await completeStep("step-1", {});

      const outcome = await router.awaitCommand(sent, never);
      expect(outcome.status).toBe("failed");
      expect(outcome.reason).toBe("later on");
      expect(outcome.caused.map((e) => e.type)).toEqual([
        "stelis.RunStarted",
        "stelis.WorkflowFailed",
      ]);
    });

    test("answers a waiter that arrives after the handler already returned", async () => {
      const hide = defineHandler({ trigger: Summarize, handler: async () => {} });
      await startRouter({}, [hide]);
      const sent = await send();
      await tick();
      await tick();

      expect((await router.awaitCommand(sent, never)).status).toBe("done");
    });

    test("resolves `pending` when the signal fires first", async () => {
      const flow = defineWorkflow({
        trigger: Summarize,
        handler: async (_sent, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter({ slow: flow });
      const sent = await send();
      const controller = new AbortController();
      const waiting = router.awaitCommand(sent, controller.signal);
      controller.abort();

      expect(await waiting).toEqual({ command: sent, status: "pending", caused: [] });
    });

    test("`handles` says whether a command settles here", async () => {
      const hide = defineHandler({ trigger: Summarize, handler: async () => {} });
      await startRouter({}, [hide]);
      expect(router.handles("Summarize")).toBe(true);
      expect(router.handles("Elsewhere")).toBe(false);
    });
  });

  test("ctx.getState reads the log, narrowed to the projection's types", async () => {
    const read: unknown[] = [];
    const counting = (...types: (typeof PlanReady | typeof IssueAssigned)[]) =>
      projection(types, { initial: () => 0, reduce: (n) => n + 1 });
    const flow = defineWorkflow({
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
    await startRouter({ counts: flow });
    await log.append(Summarize.create({ url: "a" }), { origin: "http" });

    await until(() => read.length === 3, "the reads");
    expect(read).toEqual([3, 1, 2]);
  });

  test("ctx.emit stamps the workflow's origin and instance id", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async (issue, { emit }) => {
        await emit(PlanReady.create({ url: issue.payload.url }));
      },
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    const events = await loggedEvents();
    const planReady = events.find((e) => PlanReady.is(e))!;
    expect(planReady.origin).toBe("workflow:issueFlow");
    expect(planReady.workflowId).toBe(instance.workflowId);
  });

  test("context.send routes commands locally and preserves the caller's lineage", async () => {
    let seen: unknown;
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      async handler(issue, { send }) {
        const queued = await send(Summarize.create({ url: "first" }));
        const outcome = await send(Summarize.create({ url: issue.payload.url }), { await: true });
        seen = {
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
    await startRouter({ issueFlow: flow }, [handler]);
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
    expect(seen).toEqual({
      queuedId: commands[0].id,
      status: "done",
      result: { url: "nested" },
      caused: [NoteAdded.name],
    });
  });

  test("context.send returns a rejected command outcome to its caller", async () => {
    let seen: unknown;
    await startRouter(
      {
        issueFlow: defineWorkflow({
          trigger: IssueAssigned,
          async handler(_, { send }) {
            const outcome = await send(Summarize.create({ url: "x" }), { await: true });
            seen = { status: outcome.status, reason: outcome.reason };
          },
        }),
      },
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
    expect(seen).toEqual({
      status: "rejected",
      reason: "cannot import",
    });
  });

  test("context.send returns pending when no local handler accepts a command", async () => {
    let seen: unknown;
    await startRouter({
      issueFlow: defineWorkflow({
        trigger: IssueAssigned,
        async handler(_, { send }) {
          const outcome = await send(Summarize.create({ url: "x" }), { await: true });
          seen = outcome.status;
        },
      }),
    });
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the unhandled command");
    expect(seen).toBe("pending");
  });

  test("shutdown releases context.send waits and refuses further commands", async () => {
    let receiving = false;
    let settled: string | undefined;
    let refused = false;
    await startRouter(
      {
        issueFlow: defineWorkflow({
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
      },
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
      trigger: IssueAssigned,
      handler: async (_issue, { execute }) => {
        await execute({ command: "forever" });
      },
    });
    await startRouter({ issueFlow: flow });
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
        await waitForAbort(signal);
        await handlerCleanup.promise;
        throw new Error("cleanup failed");
      },
    });
    await startRouter({ listener: flow }, [handler]);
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
      trigger: Started,
      async handler() {
        run();
      },
    });
    await log.append(Started.create({}), { origin: "stelis" });
    await startRouter({ startup: flow });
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

    test("a finished instance records WorkflowSucceeded", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async () => {},
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowSucceeded.is(e))!;
      expect(ended.payload).toEqual({ workflowId: instance.workflowId, name: "issueFlow" });
      expect(ended.workflowId).toBe(instance.workflowId);
      expect(ended.origin).toBe("workflow:issueFlow");
    });

    test("a finished instance records the result it returned on WorkflowSucceeded", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        result: z.object({ outcome: z.enum(["done", "skipped"]) }),
        handler: async () => ({ outcome: "skipped" as const }),
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowSucceeded.is(e))!;
      expect(ended.payload).toEqual({
        workflowId: instance.workflowId,
        name: "issueFlow",
        result: { outcome: "skipped" },
      });
      expect(commandEnd(ended)?.end).toEqual({ status: "done", result: { outcome: "skipped" } });
    });

    test("an instance that returns nothing records no result", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        result: z.object({ outcome: z.enum(["done"]) }),
        handler: async () => {},
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowSucceeded.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowSucceeded.is(e))!;
      expect(ended.payload).toEqual({ workflowId: instance.workflowId, name: "issueFlow" });
    });

    test("a result that does not parse fails the instance", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        result: z.object({ outcome: z.enum(["done"]) }),
        handler: async () => ({ outcome: "nope" }) as never,
      });
      await startRouter({ issueFlow: flow });
      await triggerIssue();
      await until(
        async () => (await loggedEvents()).some((e) => WorkflowFailed.is(e)),
        "the outcome",
      );

      const ended = (await loggedEvents()).find((e) => WorkflowFailed.is(e))!;
      expect(ended.payload).toMatchObject({ reason: expect.stringMatching(/no valid result/) });
    });

    test("a failed instance records WorkflowFailed with the reason", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async () => {
          throw new Error("no branch");
        },
      });
      await startRouter({ issueFlow: flow });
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
        trigger: IssueAssigned,
        handler: async () => {
          await new Promise<void>((resolve) => (release = resolve));
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();

      const waiting = router.awaitInstance(instance.workflowId, never);
      release();
      expect(await waiting).toEqual({
        workflowId: instance.workflowId,
        name: "issueFlow",
        status: "succeeded",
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
        trigger: IssueAssigned,
        handler: async (_, { execute }) => {
          await execute({ command: "plan" });
        },
      });
      await startRouter({ issueFlow: flow });
      const instance = await triggerIssue();
      const controller = new AbortController();
      const waiting = router.awaitInstance(instance.workflowId, controller.signal);
      controller.abort();
      expect(await waiting).toBeUndefined();
    });

    test("instanceFor finds the instance a command spawned, or waits for it", async () => {
      const flow = defineWorkflow({
        trigger: Summarize,
        concurrency: { limit: 1 },
        handler: async (_sent, { execute }) => {
          await execute({ command: "plan" });
        },
      });
      await startRouter({ summarizeFlow: flow });
      const [first] = await log.append(Summarize.create({ url: "a" }), { origin: "test" });
      const spawned = await router.instanceFor(first!.id, never);
      expect(spawned?.triggerEventId).toBe(first!.id);
      expect(spawned?.status).toBe("running");

      const [second] = await log.append(Summarize.create({ url: "b" }), { origin: "test" });
      const queued = await router.instanceFor(second!.id, never);
      expect(queued?.status).toBe("queued");
      expect(queued?.workflowId).not.toBe(spawned?.workflowId);
    });

    test("a replay knows a finished instance from its outcome event", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        handler: async () => {},
      });
      const failing = defineWorkflow({
        trigger: PlanReady,
        handler: async () => {
          throw new Error("broke");
        },
      });
      await startRouter({ issueFlow: flow, planFlow: failing });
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
        workflows: { issueFlow: flow, planFlow: failing },
        executor,
        warn,
      });
      await replayed.start();
      const again = replayed.snapshot();
      expect(again.find((i) => i.workflowId === finished.workflowId)).toMatchObject({
        status: "done",
      });
      expect(again.find((i) => i.workflowId === failed.workflowId)).toMatchObject({
        status: "failed",
        error: "broke",
      });
      expect(await replayed.awaitInstance(finished.workflowId, never)).toMatchObject({
        status: "succeeded",
      });
      await replayed.stop();
    });
  });

  test("snapshot hands out copies", async () => {
    const flow = defineWorkflow({
      trigger: IssueAssigned,
      handler: async () => {},
    });
    await startRouter({ issueFlow: flow });
    const instance = await triggerIssue();
    await until(() => recorded(instance.workflowId).status === "done", "the workflow to finish");

    instances()[0]!.status = "failed";
    instances()[0]!.orphanedOutcomes.push({ eventId: "x", type: "y", position: 1 });
    expect(recorded(instance.workflowId).status).toBe("done");
    expect(recorded(instance.workflowId).orphanedOutcomes).toEqual([]);
  });

  describe("where", () => {
    test("a declined trigger spawns no instance and appends nothing", async () => {
      const seen: string[] = [];
      await startRouter({
        picky: defineWorkflow({
          trigger: IssueAssigned,
          where: ({ payload }) => payload.url.endsWith("/2"),
          async handler(event) {
            seen.push(event.payload.url);
          },
        }),
      });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), { origin: "test" });
      const second = await triggerIssue("https://issues/2");
      await until(() => recorded(second.workflowId).status === "done", "the accepted trigger");

      expect(seen).toEqual(["https://issues/2"]);
      expect(instances()).toHaveLength(1);
      const outcomes = (await loggedEvents()).filter((e) => e.type.startsWith("stelis.Workflow"));
      expect(outcomes.map((e) => e.causationId)).toEqual([second.triggerEventId]);
    });

    test("a declined trigger does not count against an ignore limit", async () => {
      const gate = Promise.withResolvers<void>();
      await startRouter({
        picky: defineWorkflow({
          trigger: IssueAssigned,
          where: ({ payload }) => payload.url !== "skip",
          concurrency: { onOverlap: "ignore" },
          handler: () => gate.promise,
        }),
      });
      try {
        await triggerIssue();
        await log.append(IssueAssigned.create({ url: "skip" }), { origin: "test" });
        await tick();
        await tick();
        expect(instances()).toHaveLength(1);
        expect((await loggedEvents()).filter((e) => e.type.startsWith("stelis."))).toEqual([]);
      } finally {
        gate.resolve();
      }
    });

    test("a throwing predicate warns and declines", async () => {
      await startRouter({
        broken: defineWorkflow({
          trigger: IssueAssigned,
          where: () => {
            throw new Error("bad predicate");
          },
          handler: async () => {},
        }),
      });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), { origin: "test" });
      await until(() => warn.mock.calls.length > 0, "the warning");
      expect(warn).toHaveBeenCalledWith(
        'Workflow "broken" could not judge "IssueAssigned" as a trigger: bad predicate',
      );
      expect(instances()).toEqual([]);
    });

    test("sees the union of payloads across a trigger array", () => {
      defineWorkflow({
        trigger: [IssueAssigned, NoteAdded],
        where: (event) => {
          expectTypeOf(event.payload).toEqualTypeOf<{ url: string } | { note: string }>();
          return true;
        },
        handler: async () => {},
      });
    });
  });

  describe("overlapping triggers", () => {
    test("different triggers share a queue and retain their own lineage", async () => {
      const seen: Envelope[] = [];
      const gate = Promise.withResolvers<void>();
      await startRouter({
        combined: defineWorkflow({
          trigger: [IssueAssigned, NoteAdded],
          async handler(event) {
            seen.push(event);
            await gate.promise;
          },
        }),
      });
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
      await startRouter({ listener: flow });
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
        const replay = new WorkflowRouter({ log, workflows: { listener: flow }, executor, warn });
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
      await startRouter({
        listener: defineWorkflow({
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

    test("ignore rejects an overlapping command and leaves no instance behind", async () => {
      const gate = Promise.withResolvers<void>();
      const handler = vi.fn(async () => {
        await gate.promise;
      });
      await startRouter({
        busy: defineWorkflow({
          trigger: [IssueAssigned, Summarize],
          concurrency: { onOverlap: "ignore" },
          handler,
        }),
      });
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
      await startRouter({
        replace: defineWorkflow({
          trigger: [Summarize, IssueAssigned],
          concurrency: { onOverlap: "restart" },
          async handler(_, { execute }) {
            await execute({ command: "step" });
          },
        }),
      });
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
          trigger: IssueAssigned,
          concurrency: mode === "explicit" ? { limit: 1 } : undefined,
          handler: async (_issue, { execute }) => {
            await execute({ command: "step" });
          },
        };
        const flow = mode === "plain" ? spec : defineWorkflow(spec);
        await startRouter({ issueFlow: flow });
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
        trigger: IssueAssigned,
        concurrency: { limit },
        handler: async (_issue, { execute }) => {
          await execute({ command: "step" });
        },
      });
      await startRouter({ issueFlow: flow });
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

    test("a keyed limit lets different keys run side by side and queues triggers on one key", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        concurrency: { limit: 1, key: ({ payload }) => payload.url },
        handler: async (_issue, { execute }) => {
          await execute({ command: "step" });
        },
      });
      await startRouter({ issueFlow: flow });
      const first = await triggerIssue("https://issues/1");
      const other = await triggerIssue("https://issues/2");
      const again = await triggerIssue("https://issues/1");
      expect(recorded(first.workflowId).status).toBe("running");
      expect(recorded(other.workflowId).status).toBe("running");
      expect(recorded(again.workflowId).status).toBe("queued");

      await completeStep("step-2", { exitCode: 0 });
      await until(() => recorded(other.workflowId).status === "done", "the other key to finish");
      expect(recorded(again.workflowId).status).toBe("queued");

      await completeStep("step-1", { exitCode: 0 });
      await until(() => recorded(again.workflowId).status === "running", "the queued key to start");
      await completeStep("step-3", { exitCode: 0 });
      await until(
        () => instances().every((instance) => instance.status === "done"),
        "all instances to finish",
      );
    });

    test("a key that throws refuses the trigger", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        concurrency: {
          key: () => {
            throw new Error("no key");
          },
        },
        handler: async () => {},
      });
      await startRouter({ issueFlow: flow });
      await log.append(IssueAssigned.create({ url: "https://issues/1" }), { origin: "test" });
      await tick();
      expect(instances()).toEqual([]);
    });

    test("a queued trigger is dropped by stop() and not recorded as abandoned on the next boot", async () => {
      const flow = defineWorkflow({
        trigger: IssueAssigned,
        concurrency: { limit: 1 },
        handler: async (_issue, { execute }) => {
          await execute({ command: "forever" });
        },
      });
      await startRouter({ issueFlow: flow });
      await triggerIssue("https://issues/1");
      const queued = await triggerIssue("https://issues/2");
      expect(recorded(queued.workflowId).status).toBe("queued");

      await router.stop();
      await tick();

      const restarted = new WorkflowRouter({ log, workflows: {}, executor, warn });
      await restarted.start();
      expect(restarted.snapshot().some((i) => i.workflowId === queued.workflowId)).toBe(false);
      await restarted.stop();
    });
  });

  describe("restart", () => {
    const OLD_WORKFLOW_ID = "w-old";

    async function seedInFlight(): Promise<string> {
      const [triggerEvent] = await log.append(IssueAssigned.create({ url: "u" }), {
        origin: "test",
      });
      await log.append(
        RunStarted.create({
          runId: "t-old",
          runType: WORKFLOW_STEP_RUN_TYPE,
          tags: { workflow: "issueFlow", command: "plan" },
        }),
        {
          origin: "workflow:issueFlow",
          runId: "t-old",
          workflowId: OLD_WORKFLOW_ID,
          causationId: triggerEvent!.id,
          correlationId: triggerEvent!.correlationId,
        },
      );
      await until(() => board.get("t-old") !== undefined, "the seeded run to fold");
      return triggerEvent!.id;
    }

    test("boot replay marks a workflow id from history abandoned, not respawned", async () => {
      const triggerId = await seedInFlight();
      await startRouter({});

      const abandoned = recorded(OLD_WORKFLOW_ID);
      expect(abandoned.status).toBe("abandoned");
      expect(abandoned.name).toBe("issueFlow");
      expect(abandoned.triggerEventId).toBe(triggerId);
      expect(instances()).toHaveLength(1);
    });

    test("an outcome for an abandoned instance is recorded as orphaned", async () => {
      await seedInFlight();
      await startRouter({});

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
          runId: "t-old",
        },
      ]);
    });
  });
});
