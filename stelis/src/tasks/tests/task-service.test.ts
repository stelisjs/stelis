import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import {
  CompletionValidationError,
  NoPendingTask,
  TaskAlreadyTerminal,
  UnknownTask,
  UnregisteredTaskType,
} from "../errors.js";
import { EventLog } from "../../event-store/event-log.js";
import { buildTaskRegistry } from "../runtime.js";
import {
  stelisEvents,
  taskLifecycleEvents,
  TaskCompletionRejected,
  TaskSucceeded,
} from "../../stelisEvents.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import { TaskBoard } from "../task-board.js";
import { task } from "../task.js";
import { TaskService } from "../task-service.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";

const Rebased = event(
  "Rebased",
  z.object({ owner: z.string(), repo: z.string(), sha: z.string() }),
);
const Failed = event(
  "Failed",
  z.object({ owner: z.string(), repo: z.string(), reason: z.string() }),
);

const rebase = task({
  input: z.object({ owner: z.string(), repo: z.string(), branch: z.string().optional() }),
  onSuccess: Rebased,
  onFail: Failed,
  prompt: ({ taskId, input }) => `Rebase ${input.owner}/${input.repo}, then finish ${taskId}.`,
});

const registry = buildEventRegistry({ ...stelisEvents, Rebased, Failed });
const taskRegistry = buildTaskRegistry({ rebase });

describe("TaskService", () => {
  let log: EventLog;
  let board: TaskBoard;
  let service: TaskService;

  const dispatch = (
    taskId: string,
    input: Record<string, unknown>,
    overrides: { workflowId?: string } = {},
  ) =>
    log.append(taskLifecycleEvents.TaskDispatched.create({ taskId, taskType: "rebase", input }), {
      origin: "test",
      taskId,
      workflowId: overrides.workflowId,
    });

  async function loggedEvents(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read()) out.push(e);
    return out;
  }

  const eventsOfType = async (type: string): Promise<Envelope[]> =>
    (await loggedEvents()).filter((e) => e.type === type);

  beforeEach(() => {
    log = new EventLog({ store: new MemoryStore(), registry });
    board = new TaskBoard({ log });
    service = new TaskService({ log, taskBoard: board, taskRegistry });
  });

  afterEach(() => {
    board.stop();
  });

  describe("claim", () => {
    test("100 concurrent claims against 100 tasks claim each exactly once", async () => {
      for (let i = 0; i < 100; i++) {
        await dispatch(`t-${i}`, { owner: "acme", repo: `r-${i}` });
      }
      await board.start();

      const claimed = await Promise.all(Array.from({ length: 100 }, () => service.claim()));

      const ids = claimed.map((c) => c.taskId);
      expect(new Set(ids).size).toBe(100);
    });

    test("no pending match throws NoPendingTask", async () => {
      await board.start();
      await expect(service.claim()).rejects.toBeInstanceOf(NoPendingTask);
    });

    test("claiming a specific pending task returns its snapshot", async () => {
      await dispatch("t-1", { owner: "acme", repo: "web", branch: "feat" });
      await board.start();

      const claimed = await service.claim({ taskId: "t-1" });
      expect(claimed).toStrictEqual({
        taskId: "t-1",
        taskType: "rebase",
        input: { owner: "acme", repo: "web", branch: "feat" },
        prompt: "Rebase acme/web, then finish t-1.",
      });
    });

    test("claiming an already-claimed task throws NoPendingTask", async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();

      await service.claim({ taskId: "t-1" });
      await tick();
      await expect(service.claim({ taskId: "t-1" })).rejects.toBeInstanceOf(NoPendingTask);
    });

    test("claiming a task whose claim the board has not yet folded throws NoPendingTask", async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();
      board.stop(); // freeze the fold so the first claim's TaskClaimed never lands

      await service.claim({ taskId: "t-1" });
      expect(board.get("t-1")!.status).toBe("pending");
      await expect(service.claim({ taskId: "t-1" })).rejects.toBeInstanceOf(NoPendingTask);
    });

    test("a strict filter excludes a task lacking the field", async () => {
      await dispatch("with-field", { owner: "acme", repo: "web", branch: "main" });
      await dispatch("without-field", { owner: "acme", repo: "web" });
      await board.start();

      // Strict: only the task declaring `branch: "main"` is eligible; once it is
      // taken, the field-less task is not a strict match.
      const strict = await service.claim({ strictFilters: { branch: "main" } });
      expect(strict.taskId).toBe("with-field");
      await expect(service.claim({ strictFilters: { branch: "main" } })).rejects.toBeInstanceOf(
        NoPendingTask,
      );
    });

    test("lenient filter selects a task that omits the field", async () => {
      await dispatch("without-field", { owner: "acme", repo: "web" });
      await board.start();

      const claimed = await service.claim({ lenientFilters: { branch: "main" } });
      expect(claimed.taskId).toBe("without-field");
    });
  });

  describe("claim and reserved task types", () => {
    let stepId: string;

    // A workflow step precedes an ordinary task on the board.
    beforeEach(async () => {
      await dispatch("t-parent", { owner: "acme", repo: "web", branch: "feat" });
      await board.start();
      await service.claim({ taskId: "t-parent" });
      await tick();
      stepId = "step";
      await log.append(
        taskLifecycleEvents.TaskDispatched.create({
          taskId: stepId,
          taskType: WORKFLOW_STEP_TASK_TYPE,
          input: { workflow: "flow", command: "true" },
        }),
        { origin: "test" },
      );
      await dispatch("t-next", { owner: "acme", repo: "web", branch: "feat" });
      await tick();
    });

    test("an unfiltered claim skips the step and takes the next task", async () => {
      expect(board.query().find((t) => t.status === "pending")!.taskId).toBe(stepId);

      expect((await service.claim()).taskId).toBe("t-next");
    });

    test("a claim filtered by git context skips the step too", async () => {
      const gitContext = { owner: "acme", repo: "web", branch: "feat" };
      // The step's input declares none of these fields, so lenient matching alone
      // would hand it over.
      expect(board.query({ fields: gitContext, mode: "lenient" }).map((t) => t.taskId)).toContain(
        stepId,
      );

      const claimed = await service.claim({ lenientFilters: gitContext });
      expect(claimed.taskId).toBe("t-next");
    });

    test("naming the type claims the step", async () => {
      const claimed = await service.claim({ type: WORKFLOW_STEP_TASK_TYPE });
      expect(claimed.taskId).toBe(stepId);
      expect(claimed.taskType).toBe(WORKFLOW_STEP_TASK_TYPE);
      expect(claimed.input).toStrictEqual({
        workflow: "flow",
        command: "true",
      });
    });

    test("naming the id claims the step", async () => {
      expect((await service.claim({ taskId: stepId })).taskId).toBe(stepId);
    });
  });

  describe("the prompt a claim carries", () => {
    const serviceFor = (def: typeof rebase) =>
      new TaskService({ log, taskBoard: board, taskRegistry: buildTaskRegistry({ rebase: def }) });

    const throwing = task({
      input: rebase.input,
      onSuccess: Rebased,
      onFail: Failed,
      prompt: () => {
        throw new Error("input.missing is not defined");
      },
    });

    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();
    });

    test("is the task's own prompt, run over the claimed task", async () => {
      const claimed = await service.claim({ taskId: "t-1" });

      expect(claimed.prompt).toBe("Rebase acme/web, then finish t-1.");
    });

    test("promptOf matches what a claim of the same task would carry", async () => {
      const shown = service.promptOf("t-1");

      expect((await service.claim({ taskId: "t-1" })).prompt).toBe(shown);
    });

    test("promptOf throws UnknownTask for a task the log has never seen", () => {
      expect(() => service.promptOf("t-nope")).toThrow(UnknownTask);
    });

    // No definition, so no prompt to run.
    test("an unregistered task type cannot be claimed", async () => {
      const empty = new TaskService({ log, taskBoard: board, taskRegistry: buildTaskRegistry() });

      await expect(empty.claim({ taskId: "t-1" })).rejects.toBeInstanceOf(UnregisteredTaskType);
    });

    // A task worked from its type and input alone: there is nothing to render, and
    // nothing stands in for it.
    test("a definition with no prompt claims with none, and shows none", async () => {
      const promptless = serviceFor(
        task({ input: rebase.input, onSuccess: Rebased, onFail: Failed }),
      );

      expect(promptless.promptOf("t-1")).toBeUndefined();
      const claimed = await promptless.claim({ taskId: "t-1" });
      expect(claimed.prompt).toBeUndefined();
      // Claimed like any other task: the missing prompt is not a failure.
      expect(claimed).toMatchObject({ taskId: "t-1", input: { owner: "acme", repo: "web" } });
      expect(board.get("t-1")?.status).toBe("running");
    });

    test("a prompt that throws fails the claim and leaves the task pending", async () => {
      await expect(serviceFor(throwing).claim({ taskId: "t-1" })).rejects.toThrow(
        /task type "rebase".*input.missing is not defined/s,
      );

      await tick();
      expect(board.get("t-1")?.status).toBe("pending");
      expect(await eventsOfType("stelis.TaskClaimed")).toHaveLength(0);
    });
  });

  describe("inspect", () => {
    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();
    });

    test("describes merged-input completion and includes the input that participates", () => {
      const inspected = service.inspect("t-1");

      expect(inspected).toMatchObject({
        taskId: "t-1",
        taskType: "rebase",
        status: "pending",
        input: { owner: "acme", repo: "web" },
        prompt: "Rebase acme/web, then finish t-1.",
        completion: {
          success: {
            event: "Rebased",
            validationMode: "merged_input",
            existingInput: { owner: "acme", repo: "web" },
            exact: true,
            schema: { required: ["owner", "repo", "sha"] },
          },
          failure: {
            event: "Failed",
            validationMode: "merged_input",
            existingInput: { owner: "acme", repo: "web" },
            schema: { required: ["owner", "repo", "reason"] },
          },
        },
      });
    });

    test("describes a per-run success schema as data-only", () => {
      const perRun = new TaskService({
        log,
        taskBoard: board,
        taskRegistry,
        successSchemaOf: () =>
          z.object({
            summary: z.string().default("done"),
            count: z.coerce.number(),
          }),
      });

      expect(perRun.inspect("t-1").completion.success).toMatchObject({
        event: "Rebased",
        validationMode: "data_only",
        exact: false,
        schema: {
          properties: {
            summary: { type: "string", default: "done" },
            count: { type: "number" },
          },
          required: ["count"],
        },
        limitations: [expect.stringContaining("uses coercion")],
      });
      expect(perRun.inspect("t-1").completion.success).not.toHaveProperty("existingInput");
    });
  });

  describe("waitForPending", () => {
    test("resolves at once when a claimable task is already on the board", async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();

      expect((await service.waitForPending())?.taskId).toBe("t-1");
    });

    test("resolves on the dispatch that makes one claimable", async () => {
      await board.start();
      const waiting = service.waitForPending();
      await tick();

      await dispatch("t-1", { owner: "acme", repo: "web" });

      expect((await waiting)?.taskId).toBe("t-1");
    });

    test("ignores a dispatch the filters exclude", async () => {
      await board.start();
      const waiting = service.waitForPending({ strictFilters: { repo: "web" } });
      await dispatch("t-other", { owner: "acme", repo: "docs" });
      await tick();
      await dispatch("t-1", { owner: "acme", repo: "web" });

      expect((await waiting)?.taskId).toBe("t-1");
    });

    test("a claimed task is not work, so the wait stands until the next dispatch", async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();
      await service.claim({ taskId: "t-1" });
      await tick();

      expect(await service.waitForPending({}, { timeoutMs: 5 })).toBeUndefined();

      const waiting = service.waitForPending();
      await tick();
      await dispatch("t-2", { owner: "acme", repo: "web" });
      expect((await waiting)?.taskId).toBe("t-2");
    });

    test("aborts via signal", async () => {
      await board.start();
      const controller = new AbortController();
      const waiting = service.waitForPending({}, { signal: controller.signal });
      await tick();
      controller.abort(new Error("caller went away"));

      await expect(waiting).rejects.toThrow(/caller went away/);
    });
  });

  describe("waitForOutcome", () => {
    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await board.start();
      await service.claim({ taskId: "t-1" });
      await tick();
    });

    test("waiting on an outcome still completing resolves from the completion bridge", async () => {
      const data = { sha: "abc123" };

      const completing = service.succeed("t-1", data); // not awaited
      // succeed's synchronous prefix has already marked the task terminal; the
      // board has folded nothing yet.
      expect(board.get("t-1")!.status).toBe("running");
      expect(await service.waitForOutcome("t-1")).toEqual({
        status: "succeeded",
        data,
      });
      await completing;

      // Folded path: the same outcome once the board has caught up.
      await tick();
      expect(await service.waitForOutcome("t-1")).toEqual({
        status: "succeeded",
        data,
      });
    });

    test("a timed-out wait can re-enter and resume", async () => {
      expect(await service.waitForOutcome("t-1", { timeoutMs: 5 })).toEqual({
        status: "timeout",
      });

      const waiting = service.waitForOutcome("t-1");
      await tick();
      await service.succeed("t-1", { sha: "abc123" });
      expect(await waiting).toEqual({
        status: "succeeded",
        data: { sha: "abc123" },
      });
    });

    test("aborts via signal", async () => {
      const controller = new AbortController();
      const waiting = service.waitForOutcome("t-1", { signal: controller.signal });
      await tick();
      controller.abort(new Error("caller went away"));

      await expect(waiting).rejects.toThrow(/caller went away/);
    });

    test("an unknown task throws UnknownTask", async () => {
      await expect(service.waitForOutcome("t-99")).rejects.toBeInstanceOf(UnknownTask);
    });

    test("resolves with the task outcome", async () => {
      const waiting = service.waitForOutcome("t-1");
      await tick();
      await service.succeed("t-1", { sha: "abc123" });

      expect(await waiting).toEqual({
        status: "succeeded",
        data: { sha: "abc123" },
      });
    });
  });

  describe("succeed / fail", () => {
    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" }, { workflowId: "w-1" });
      await board.start();
    });

    test("succeeds from pending and appends the two causation-chained events", async () => {
      await service.succeed("t-1", { sha: "abc123" });

      const events = await loggedEvents();
      const succeeded = events.find((e) => e.type === "stelis.TaskSucceeded")!;
      const outcome = events.find((e) => e.type === "Rebased")!;

      expect(succeeded.payload).toEqual({ taskId: "t-1", data: { sha: "abc123" } });
      expect(outcome.payload).toEqual({ owner: "acme", repo: "web", sha: "abc123" });
      // Chained: outcome caused by the lifecycle event, sharing its correlation,
      // carrying the task's workflow.
      expect(outcome.causationId).toBe(succeeded.id);
      expect(outcome.correlationId).toBe(succeeded.correlationId);
      expect(outcome.workflowId).toBe("w-1");
      expect(succeeded.workflowId).toBe("w-1");
      // Exactly dispatch, lifecycle and outcome, with no stray append.
      expect(events).toHaveLength(3);
    });

    test("double completion is rejected", async () => {
      await service.succeed("t-1", { sha: "abc123" });
      await tick();
      await expect(service.succeed("t-1", { sha: "def456" })).rejects.toBeInstanceOf(
        TaskAlreadyTerminal,
      );
    });

    test("invalid data returns the issues, leaves state unchanged, and emits the diagnostic", async () => {
      await expect(service.succeed("t-1", {})).rejects.toMatchObject({
        name: "CompletionValidationError",
      });

      let caught: unknown;
      try {
        await service.succeed("t-1", {});
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CompletionValidationError);
      expect((caught as CompletionValidationError).issues[0]?.path).toEqual(["sha"]);

      await tick();
      expect(board.get("t-1")!.status).toBe("pending");

      const events = await loggedEvents();
      expect(events.some((e) => e.type === TaskSucceeded.name)).toBe(false);
      const rejected = events.filter((e) => e.type === TaskCompletionRejected.name);
      expect(rejected).toHaveLength(2);
      expect(rejected[0]!.payload).toMatchObject({ taskId: "t-1" });
    });

    test("two concurrent succeeds append exactly one terminal, the other rejects", async () => {
      const results = await Promise.allSettled([
        service.succeed("t-1", { sha: "abc123" }),
        service.succeed("t-1", { sha: "def456" }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(TaskAlreadyTerminal);

      const events = await loggedEvents();
      expect(events.filter((e) => e.type === "stelis.TaskSucceeded")).toHaveLength(1);
      expect(events.filter((e) => e.type === "Rebased")).toHaveLength(1);
    });

    test("succeed racing fail completes once with a single lifecycle + outcome", async () => {
      const results = await Promise.allSettled([
        service.succeed("t-1", { sha: "abc123" }),
        service.fail("t-1", { reason: "conflict" }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(TaskAlreadyTerminal);

      const events = await loggedEvents();
      const lifecycle = events.filter(
        (e) => e.type === "stelis.TaskSucceeded" || e.type === "stelis.TaskFailed",
      );
      const outcome = events.filter((e) => e.type === "Rebased" || e.type === "Failed");
      expect(lifecycle).toHaveLength(1);
      expect(outcome).toHaveLength(1);
    });

    test("a claim racing a concurrent succeed of the same task rejects with NoPendingTask", async () => {
      const [, claimed] = await Promise.allSettled([
        service.succeed("t-1", { sha: "abc123" }),
        service.claim(),
      ]);

      expect(claimed.status).toBe("rejected");
      expect((claimed as PromiseRejectedResult).reason).toBeInstanceOf(NoPendingTask);

      await tick();
      expect(board.get("t-1")!.status).toBe("succeeded");
    });
  });
});
