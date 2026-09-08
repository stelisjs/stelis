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
import {
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
} from "../runtime.js";
import {
  AskAbandoned,
  AskAnswered,
  stelisEvents,
  taskLifecycleEvents,
  TaskCompletionRejected,
  TaskSucceeded,
} from "../../stelisEvents.js";
import { ASK_TASK_TYPE } from "../../stelisTasks.js";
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
    log.append(
      taskLifecycleEvents.TaskDispatched.create({ taskId, taskType: "rebase", input }),
      { origin: "test", taskId, workflowId: overrides.workflowId },
    );

  // Dispatches an ask and lets the board fold it, so callers that read the ask
  // back (claim, wait, abandonment) see it.
  async function askFor(
    parentTaskId: string,
    questions: Record<string, string>,
  ): Promise<string> {
    const askId = await service.askFor(parentTaskId, questions);
    await tick();
    return askId;
  }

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
    installRuntime({ log, registry: taskRegistry });
  });

  afterEach(() => {
    uninstallRuntime();
    board.stop();
  });

  describe("claim", () => {
    test("100 concurrent claims against 100 tasks claim each exactly once", async () => {
      for (let i = 0; i < 100; i++) {
        await dispatch(`t-${i}`, { owner: "acme", repo: `r-${i}` });
      }
      await board.start();

      const claimed = await Promise.all(
        Array.from({ length: 100 }, () => service.claim()),
      );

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
      await expect(
        service.claim({ strictFilters: { branch: "main" } }),
      ).rejects.toBeInstanceOf(NoPendingTask);
    });

    test("lenient filter selects a task that omits the field", async () => {
      await dispatch("without-field", { owner: "acme", repo: "web" });
      await board.start();

      const claimed = await service.claim({ lenientFilters: { branch: "main" } });
      expect(claimed.taskId).toBe("without-field");
    });
  });

  describe("claim and reserved task types", () => {
    let askId: string;

    // An ask that is the oldest *pending* task on the board: its parent is
    // already running, and an agent task follows it.
    beforeEach(async () => {
      await dispatch("t-parent", { owner: "acme", repo: "web", branch: "feat" });
      await board.start();
      await service.claim({ taskId: "t-parent" });
      await tick();
      askId = await askFor("t-parent", { base: "which base?" });
      await dispatch("t-next", { owner: "acme", repo: "web", branch: "feat" });
      await tick();
    });

    test("an unfiltered claim skips the ask and takes the next task", async () => {
      expect(board.query().find((t) => t.status === "pending")!.taskId).toBe(askId);

      expect((await service.claim()).taskId).toBe("t-next");
    });

    test("a claim filtered by git context skips the ask too", async () => {
      const gitContext = { owner: "acme", repo: "web", branch: "feat" };
      // The ask's input declares none of these fields, so lenient matching alone
      // would hand it over.
      expect(
        board.query({ fields: gitContext, mode: "lenient" }).map((t) => t.taskId),
      ).toContain(askId);

      const claimed = await service.claim({ lenientFilters: gitContext });
      expect(claimed.taskId).toBe("t-next");
    });

    test("naming the type claims the ask", async () => {
      const claimed = await service.claim({ type: ASK_TASK_TYPE });
      expect(claimed.taskId).toBe(askId);
      expect(claimed.taskType).toBe(ASK_TASK_TYPE);
      expect(claimed.input).toStrictEqual({
        parentTaskId: "t-parent",
        questions: { base: "which base?" },
      });
    });

    test("naming the id claims the ask", async () => {
      expect((await service.claim({ taskId: askId })).taskId).toBe(askId);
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

  describe("askFor", () => {
    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" });
      await dispatch("t-2", { owner: "acme", repo: "api" });
      await board.start();
    });

    test("dispatches an ask carrying the parent id and every question", async () => {
      const askId = await askFor("t-1", {
        base: "which base?",
        strategy: "rebase or merge?",
      });

      const ask = board.get(askId)!;
      expect(ask.taskType).toBe(ASK_TASK_TYPE);
      expect(ask.status).toBe("pending");
      expect(ask.input).toStrictEqual({
        parentTaskId: "t-1",
        questions: { base: "which base?", strategy: "rebase or merge?" },
      });
      // The ask belongs to the same story as the task that raised it.
      expect(ask.correlationId).toBe(board.get("t-1")!.correlationId);

      const askDispatch = (await eventsOfType(taskLifecycleEvents.TaskDispatched.name)).find(
        (e) => (e.payload as { taskId: string }).taskId === askId,
      )!;
      expect(askDispatch.origin).toBe("server");
    });

    test("a query by parent id finds the ask and leaves unrelated asks alone", async () => {
      const mine = await askFor("t-1", { base: "which base?" });
      const theirs = await askFor("t-2", { base: "which base?" });

      expect(
        board.query({ taskType: ASK_TASK_TYPE, fields: { parentTaskId: "t-1" } }).map(
          (t) => t.taskId,
        ),
      ).toEqual([mine]);
      expect(
        board.query({ taskType: ASK_TASK_TYPE, fields: { parentTaskId: "t-2" } }).map(
          (t) => t.taskId,
        ),
      ).toEqual([theirs]);
    });

    test("an unknown parent throws UnknownTask", async () => {
      await expect(service.askFor("t-99", { base: "?" })).rejects.toBeInstanceOf(
        UnknownTask,
      );
    });

    test("a terminal parent throws TaskAlreadyTerminal", async () => {
      await service.succeed("t-1", { sha: "abc123" });
      await tick();
      await expect(service.askFor("t-1", { base: "?" })).rejects.toBeInstanceOf(
        TaskAlreadyTerminal,
      );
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

    test("returns durable asks in bounded pages", async () => {
      const first = await askFor("t-1", { base: "which base?" });
      const second = await askFor("t-1", { strategy: "rebase or merge?" });

      const pageOne = service.inspect("t-1", { askLimit: 1 }).asks;
      expect(pageOne).toEqual({
        items: [{ askId: first, status: "pending", questions: { base: "which base?" } }],
        total: 2,
        limit: 1,
        nextCursor: "1",
      });
      expect(service.inspect("t-1", { askCursor: pageOne.nextCursor, askLimit: 1 }).asks)
        .toMatchObject({
          items: [{ askId: second, questions: { strategy: "rebase or merge?" } }],
          total: 2,
          limit: 1,
        });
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

    test("answering an ask resolves the waiter with the answers", async () => {
      const askId = await askFor("t-1", {
        base: "which base?",
        strategy: "rebase or merge?",
      });

      const waiting = service.waitForOutcome(askId);
      await tick();
      const answers = { base: "origin/main", strategy: "rebase" };
      await service.succeed(askId, { answers });

      expect(await waiting).toEqual({ status: "succeeded", data: { answers } });
      const [answered] = await eventsOfType(AskAnswered.name);
      expect(answered!.payload).toEqual({ parentTaskId: "t-1", answers });
    });

    test("waiting on an outcome still completing resolves from the completion bridge", async () => {
      const askId = await askFor("t-1", { base: "which base?" });
      const answers = { base: "origin/main" };

      const completing = service.succeed(askId, { answers }); // not awaited
      // succeed's synchronous prefix has already marked the task terminal; the
      // board has folded nothing yet.
      expect(board.get(askId)!.status).toBe("pending");
      expect(await service.waitForOutcome(askId)).toEqual({
        status: "succeeded",
        data: { answers },
      });
      await completing;

      // Folded path: the same outcome once the board has caught up.
      await tick();
      expect(await service.waitForOutcome(askId)).toEqual({
        status: "succeeded",
        data: { answers },
      });
    });

    test("a timed-out wait can re-enter and resume", async () => {
      const askId = await askFor("t-1", { base: "which base?" });

      expect(await service.waitForOutcome(askId, { timeoutMs: 5 })).toEqual({
        status: "timeout",
      });

      const waiting = service.waitForOutcome(askId);
      await tick();
      await service.succeed(askId, { answers: { base: "origin/main" } });
      expect(await waiting).toEqual({
        status: "succeeded",
        data: { answers: { base: "origin/main" } },
      });
    });

    test("aborts via signal", async () => {
      const askId = await askFor("t-1", { base: "which base?" });

      const controller = new AbortController();
      const waiting = service.waitForOutcome(askId, { signal: controller.signal });
      await tick();
      controller.abort(new Error("caller went away"));

      await expect(waiting).rejects.toThrow(/caller went away/);
    });

    test("an unknown task throws UnknownTask", async () => {
      await expect(service.waitForOutcome("t-99")).rejects.toBeInstanceOf(UnknownTask);
    });

    test("resolves with the outcome of any task, not just an ask", async () => {
      const waiting = service.waitForOutcome("t-1");
      await tick();
      await service.succeed("t-1", { sha: "abc123" });

      expect(await waiting).toEqual({
        status: "succeeded",
        data: { sha: "abc123" },
      });
    });

    test("two asks against one parent both stand and resolve independently", async () => {
      const first = await askFor("t-1", { base: "which base?" });
      const second = await askFor("t-1", { strategy: "rebase or merge?" });
      expect(second).not.toBe(first);
      expect(
        board.query({ taskType: ASK_TASK_TYPE, fields: { parentTaskId: "t-1" } }),
      ).toHaveLength(2);

      const waitingFirst = service.waitForOutcome(first);
      const waitingSecond = service.waitForOutcome(second);
      await tick();

      await service.succeed(first, { answers: { base: "origin/main" } });
      expect(await waitingFirst).toEqual({
        status: "succeeded",
        data: { answers: { base: "origin/main" } },
      });

      await service.succeed(second, { answers: { strategy: "rebase" } });
      expect(await waitingSecond).toEqual({
        status: "succeeded",
        data: { answers: { strategy: "rebase" } },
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
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        TaskAlreadyTerminal,
      );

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
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        TaskAlreadyTerminal,
      );

      const events = await loggedEvents();
      const lifecycle = events.filter(
        (e) => e.type === "stelis.TaskSucceeded" || e.type === "stelis.TaskFailed",
      );
      const outcome = events.filter(
        (e) => e.type === "Rebased" || e.type === "Failed",
      );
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

    test("an answer key nobody asked about is accepted, not rejected", async () => {
      const askId = await askFor("t-1", { base: "which base?" });

      await service.succeed(askId, { answers: { neverAsked: "surprise" } });

      const [answered] = await eventsOfType(AskAnswered.name);
      expect(answered!.payload).toEqual({
        parentTaskId: "t-1",
        answers: { neverAsked: "surprise" },
      });
    });
  });

  describe("abandoning asks", () => {
    beforeEach(async () => {
      await dispatch("t-1", { owner: "acme", repo: "web" }, { workflowId: "w-1" });
      await dispatch("t-2", { owner: "acme", repo: "api" });
      await board.start();
    });

    test("completing a parent fails its pending ask and releases the waiter", async () => {
      const askId = await askFor("t-1", { base: "which base?" });
      const untouched = await askFor("t-2", { base: "which base?" });

      const waiting = service.waitForOutcome(askId);
      await tick();
      await service.succeed("t-1", { sha: "abc123" });

      expect(await waiting).toMatchObject({
        status: "failed",
        data: { reason: expect.stringMatching(/"t-1" succeeded/) },
      });

      const [abandoned] = await eventsOfType(AskAbandoned.name);
      expect(abandoned!.payload).toMatchObject({ parentTaskId: "t-1" });

      await tick();
      expect(board.get(askId)!.status).toBe("failed");
      // An ask against another parent is unaffected.
      expect(board.get(untouched)!.status).toBe("pending");
    });

    test("a claimed ask is abandoned as well", async () => {
      const askId = await askFor("t-1", { base: "which base?" });
      await service.claim({ taskId: askId });
      await tick();
      expect(board.get(askId)!.status).toBe("running");

      await service.fail("t-1", { reason: "conflict" });
      await tick();

      expect(board.get(askId)!.status).toBe("failed");
      const [abandoned] = await eventsOfType(AskAbandoned.name);
      expect(abandoned!.payload).toMatchObject({ parentTaskId: "t-1" });
    });

    test("an answered ask is left alone when its parent completes", async () => {
      const askId = await askFor("t-1", { base: "which base?" });
      await service.succeed(askId, { answers: { base: "origin/main" } });
      await tick();

      await service.succeed("t-1", { sha: "abc123" });
      await tick();

      expect(board.get(askId)!.status).toBe("succeeded");
      expect(await eventsOfType(AskAbandoned.name)).toHaveLength(0);
    });
  });
});
