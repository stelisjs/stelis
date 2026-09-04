import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { definePipeline, type PipelineSetup } from "../pipeline.js";
import {
  PipelineRouter,
  UNKNOWN_PIPELINE_NAME,
  type PipelineInstance,
} from "../pipeline-router.js";
import { buildTaskRegistry, installRuntime, uninstallRuntime } from "../runtime.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { CommandRejected, stelisEvents, TaskDispatched } from "../../stelisEvents.js";
import { TaskBoard } from "../task-board.js";
import { task } from "../task.js";
import { TaskService } from "../task-service.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";

const branch = z.object({ owner: z.string(), repo: z.string(), branch: z.string() });

const BranchImplemented = event("BranchImplemented", branch);
const Rebased = event("Rebased", branch.extend({ sha: z.string() }));
const RebaseFailed = event("RebaseFailed", branch.extend({ reason: z.string() }));
const Linted = event("Linted", branch);
const LintFailed = event("LintFailed", branch.extend({ reason: z.string() }));
const ReadyForReview = event("ReadyForReview", branch);
const Boom = event("Boom", z.object({}));
const Later = event("Later", z.object({}));
const Rogue = event("Rogue", z.object({}));

// Nothing in this suite reads a prompt.
const say = (what: string) => () => what;

const rebase = task({ input: branch, onSuccess: Rebased, onFail: RebaseFailed, prompt: say("rebase") });
const lint = task({ input: branch, onSuccess: Linted, onFail: LintFailed, prompt: say("lint") });
// Deliberately left out of `tasks`, so dispatching it rejects.
const unregistered = task({
  input: branch,
  onSuccess: Linted,
  onFail: LintFailed,
  prompt: say("unregistered"),
});

const tasks = { rebase, lint };
const Finish = command("Finish", branch);
const Detonate = command("Detonate", z.object({}));
const commands = buildCommandRegistry({ Finish, Detonate });

const registry = buildEventRegistry({
  ...stelisEvents,
  BranchImplemented,
  Rebased,
  RebaseFailed,
  Linted,
  LintFailed,
  ReadyForReview,
  Boom,
  Later,
  Rogue,
});
const taskRegistry = buildTaskRegistry(tasks);

type BranchContext = z.infer<typeof branch>;

const aBranch: BranchContext = { owner: "acme", repo: "web", branch: "feat" };

// Records the argument names an inline action (one written in `createMachine`
// rather than in the `setup` block) is handed.
let inlineActionArgs: string[] = [];

const finishBranch = definePipeline({
  name: "finishBranch",
  trigger: BranchImplemented,
  input: (e) => ({ owner: e.payload.owner, repo: e.payload.repo, branch: e.payload.branch }),
  // Annotating `setup` is how a pipeline gets `config.tasks` typing: `tasks.rebase`
  // is checked against that task's input schema here.
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: {
        context: {} as BranchContext,
        input: {} as BranchContext,
        events: {} as
          | { type: "Rebased" }
          | { type: "RebaseFailed" }
          | { type: "Linted" }
          | { type: "LintFailed" },
      },
      actions: {
        dispatchRebase: ({ context, tasks }) => tasks.rebase(context),
        dispatchLint: ({ context, tasks }) => tasks.lint(context),
        announceReady: ({ context, emit }) => emit(ReadyForReview.create(context)),
      },
    }).createMachine({
      id: "finishBranch",
      context: ({ input }) => input,
      initial: "rebasing",
      states: {
        rebasing: {
          entry: ["dispatchRebase", (args) => inlineActionArgs.push(...Object.keys(args))],
          on: { Rebased: "linting", RebaseFailed: "failed" },
        },
        linting: {
          entry: "dispatchLint",
          on: { Linted: "done", LintFailed: "failed" },
        },
        done: { type: "final", entry: "announceReady" },
        failed: { type: "final" },
      },
    }),
});

// Dispatches from a `setTimeout`, to prove the injection survives a deferred call.
const deferred = definePipeline({
  name: "deferred",
  trigger: Later,
  input: () => aBranch,
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as BranchContext, input: {} as BranchContext },
      actions: {
        dispatchLater: ({ context, tasks }) => {
          setTimeout(() => void tasks.rebase(context), 0);
        },
      },
    }).createMachine({
      id: "deferred",
      context: ({ input }) => input,
      initial: "waiting",
      states: { waiting: { entry: "dispatchLater" } },
    }),
});

const explodes = definePipeline({
  name: "explodes",
  trigger: Boom,
  input: () => aBranch,
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as BranchContext, input: {} as BranchContext },
      actions: {
        throwUp: () => {
          throw new Error("action blew up");
        },
      },
    }).createMachine({
      id: "explodes",
      context: ({ input }) => input,
      initial: "starting",
      states: { starting: { entry: "throwUp" } },
    }),
});

const rogue = definePipeline({
  name: "rogue",
  trigger: Rogue,
  input: () => aBranch,
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as BranchContext, input: {} as BranchContext },
      actions: {
        dispatchUnregistered: ({ context }) => unregistered(context),
      },
    }).createMachine({
      id: "rogue",
      context: ({ input }) => input,
      initial: "starting",
      states: { starting: { entry: "dispatchUnregistered" } },
    }),
});

// The same machine as `finishBranch`, spawned by a command instead of an event.
const finishOnCommand = definePipeline({
  name: "finishOnCommand",
  trigger: Finish,
  input: (e) => ({ owner: e.payload.owner, repo: e.payload.repo, branch: e.payload.branch }),
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as BranchContext, input: {} as BranchContext },
      actions: { dispatchRebase: ({ context, tasks }) => tasks.rebase(context) },
    }).createMachine({
      id: "finishOnCommand",
      context: ({ input }) => input,
      initial: "rebasing",
      states: { rebasing: { entry: "dispatchRebase", on: { Rebased: "done" } }, done: { type: "final" } },
    }),
});

const explodesOnCommand = definePipeline({
  name: "explodesOnCommand",
  trigger: Detonate,
  input: () => aBranch,
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as BranchContext, input: {} as BranchContext },
      actions: {
        throwUp: () => {
          throw new Error("entry blew up");
        },
      },
    }).createMachine({
      id: "explodesOnCommand",
      context: ({ input }) => input,
      initial: "starting",
      states: { starting: { entry: "throwUp" } },
    }),
});

const allPipelines = [finishBranch, deferred, explodes, rogue, finishOnCommand, explodesOnCommand];

describe("PipelineRouter", () => {
  let log: EventLog;
  let board: TaskBoard;
  let service: TaskService;
  let router: PipelineRouter;
  let warn: ReturnType<typeof vi.fn>;

  // Retries `predicate` between event-loop turns until it holds. The router
  // follows the log through an async iterator, so a routed event lands a few
  // turns after the append that produced it.
  async function until(
    predicate: () => boolean | Promise<boolean>,
    what: string,
  ): Promise<void> {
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

  const dispatchesFor = async (pipelineId: string): Promise<Envelope[]> =>
    (await loggedEvents()).filter(
      (e) => TaskDispatched.is(e) && e.pipelineId === pipelineId,
    );

  const instances = (): PipelineInstance[] => router.snapshot();
  const recorded = (pipelineId: string): PipelineInstance =>
    instances().find((i) => i.pipelineId === pipelineId)!;

  // Appends `trigger` and waits until the router has spawned the instance it
  // spawns, plus the dispatch its entry action makes.
  async function spawnBy(
    pending: { type: string; payload: unknown },
    name: string,
  ): Promise<PipelineInstance> {
    await log.append(pending, { origin: "test" });
    await until(() => instances().some((i) => i.name === name), `an instance of "${name}"`);
    return instances().find((i) => i.name === name)!;
  }

  async function trigger(branchName: string): Promise<PipelineInstance> {
    const before = new Set(instances().map((i) => i.pipelineId));
    await log.append(
      BranchImplemented.create({ owner: "acme", repo: "web", branch: branchName }),
      { origin: "test" },
    );
    await until(
      () => instances().some((i) => !before.has(i.pipelineId)),
      `an instance spawned for "${branchName}"`,
    );
    const { pipelineId } = instances().find((i) => !before.has(i.pipelineId))!;
    await until(
      async () => (await dispatchesFor(pipelineId)).length > 0,
      "the entry action to dispatch",
    );
    return recorded(pipelineId);
  }

  // The task an instance dispatched most recently, folded onto the board so the
  // service can complete it.
  async function pendingTaskOf(pipelineId: string): Promise<string> {
    await until(
      () =>
        board.query({}).some((t) => t.pipelineId === pipelineId && t.status === "pending"),
      `a pending task for ${pipelineId}`,
    );
    const pending = board
      .query({})
      .filter((t) => t.pipelineId === pipelineId && t.status === "pending");
    return pending.at(-1)!.taskId;
  }

  async function startRouter(pipelines = allPipelines): Promise<void> {
    router = new PipelineRouter({ log, pipelines, tasks, warn });
    await router.start();
  }

  beforeEach(async () => {
    inlineActionArgs = [];
    warn = vi.fn();
    log = new EventLog({ store: new MemoryStore(), registry, commands });
    board = new TaskBoard({ log });
    await board.start();
    service = new TaskService({ log, taskBoard: board, taskRegistry });
    installRuntime({ log, registry: taskRegistry });
  });

  afterEach(() => {
    router?.stop();
    board.stop();
    uninstallRuntime();
  });

  test("a trigger event spawns an instance with the mapped input", async () => {
    await startRouter();
    const instance = await trigger("feat-a");

    expect(instance.name).toBe("finishBranch");
    expect(instance.status).toBe("running");
    expect(instance.stateValue).toBe("rebasing");
    expect(instance.context).toEqual({ owner: "acme", repo: "web", branch: "feat-a" });

    const [triggerEvent] = await loggedEvents();
    expect(instance.triggerEventId).toBe(triggerEvent!.id);
    expect(instance.startedAtPosition).toBe(triggerEvent!.position);
  });

  test("a second trigger spawns an independent instance", async () => {
    await startRouter();
    const first = await trigger("feat-a");
    const second = await trigger("feat-b");

    expect(second.pipelineId).not.toBe(first.pipelineId);
    expect(second.context).toEqual({ owner: "acme", repo: "web", branch: "feat-b" });
    expect(instances().map((i) => i.pipelineId)).toEqual([
      first.pipelineId,
      second.pipelineId,
    ]);
  });

  test("an entry-action dispatch is stamped with the actor's scope", async () => {
    await startRouter();
    const instance = await trigger("feat-a");

    const [triggerEvent] = await loggedEvents();
    const [dispatched] = await dispatchesFor(instance.pipelineId);
    expect(dispatched!.payload).toMatchObject({
      taskType: "rebase",
      input: { owner: "acme", repo: "web", branch: "feat-a" },
    });
    expect(dispatched!.pipelineId).toBe(instance.pipelineId);
    expect(dispatched!.origin).toBe("pipeline:finishBranch");
    // The trigger event caused the spawn, so it is the causation of whatever the
    // entry action dispatches, and its story continues.
    expect(dispatched!.causationId).toBe(triggerEvent!.id);
    expect(dispatched!.correlationId).toBe(triggerEvent!.correlationId);
  });

  test("completing the task routes the outcome back into the same instance", async () => {
    await startRouter();
    const first = await trigger("feat-a");
    const second = await trigger("feat-b");

    await service.succeed(await pendingTaskOf(first.pipelineId), { sha: "abc123" });

    await until(
      () => recorded(first.pipelineId).stateValue === "linting",
      "the first instance to advance",
    );
    expect(recorded(second.pipelineId).stateValue).toBe("rebasing");

    // Advancing dispatched the next task, caused by the outcome event that
    // advanced it.
    const outcome = (await loggedEvents()).find(
      (e) => e.type === "Rebased" && e.pipelineId === first.pipelineId,
    );
    const dispatches = await dispatchesFor(first.pipelineId);
    expect(dispatches).toHaveLength(2);
    expect(dispatches[1]!.payload).toMatchObject({ taskType: "lint" });
    expect(dispatches[1]!.causationId).toBe(outcome!.id);
    expect(await dispatchesFor(second.pipelineId)).toHaveLength(1);
  });

  test("a final state records the instance done and emits from its entry action", async () => {
    await startRouter();
    const instance = await trigger("feat-a");

    await service.succeed(await pendingTaskOf(instance.pipelineId), { sha: "abc123" });
    await until(
      () => recorded(instance.pipelineId).stateValue === "linting",
      "the instance to advance",
    );
    await service.succeed(await pendingTaskOf(instance.pipelineId), {});

    await until(
      () => recorded(instance.pipelineId).status === "done",
      "the instance to finish",
    );
    const done = recorded(instance.pipelineId);
    expect(done.stateValue).toBe("done");
    expect(done.endedAtPosition).toBeGreaterThan(done.startedAtPosition);

    await until(
      async () => (await loggedEvents()).some((e) => e.type === "ReadyForReview"),
      "the final-state entry action to emit",
    );
    const announced = (await loggedEvents()).find((e) => e.type === "ReadyForReview")!;
    expect(announced.pipelineId).toBe(instance.pipelineId);
    expect(announced.origin).toBe("pipeline:finishBranch");
    expect(announced.payload).toEqual({ owner: "acme", repo: "web", branch: "feat-a" });
  });

  test("a failing outcome ends the instance in the machine's failed state", async () => {
    await startRouter();
    const instance = await trigger("feat-a");

    await service.fail(await pendingTaskOf(instance.pipelineId), { reason: "conflicts" });

    // The run completed: `failed` is one of the machine's final states, not an
    // instance that broke.
    await until(
      () => recorded(instance.pipelineId).status === "done",
      "the instance to reach a final state",
    );
    expect(recorded(instance.pipelineId).stateValue).toBe("failed");
  });

  describe("a command trigger", () => {
    const rejections = async () => (await loggedEvents()).filter((e) => CommandRejected.is(e));

    test("spawns an instance whose dispatches are caused by the command", async () => {
      await startRouter();
      const [sent] = await log.append(Finish.create(aBranch), { origin: "http" });
      await until(() => instances().some((i) => i.name === "finishOnCommand"), "the spawn");
      const instance = instances().find((i) => i.name === "finishOnCommand")!;

      await until(
        async () => (await dispatchesFor(instance.pipelineId)).length > 0,
        "the entry dispatch",
      );
      const [dispatched] = await dispatchesFor(instance.pipelineId);
      expect(dispatched).toMatchObject({
        causationId: sent!.id,
        correlationId: sent!.correlationId,
        origin: "pipeline:finishOnCommand",
      });
      expect(await rejections()).toEqual([]);
    });

    test("an entry action that throws before appending records the refusal", async () => {
      await startRouter();
      const [sent] = await log.append(Detonate.create({}), { origin: "http" });

      await until(async () => (await rejections()).length > 0, "the rejection to land");
      const [rejected] = await rejections();
      expect(rejected).toMatchObject({
        payload: { commandId: sent!.id, command: "Detonate", reason: "entry blew up" },
        causationId: sent!.id,
        correlationId: sent!.correlationId,
        origin: "pipeline:explodesOnCommand",
      });
      expect(rejected!.pipelineId).toBeUndefined();
      expect(instances().find((i) => i.name === "explodesOnCommand")!.status).toBe("failed");
    });

    test("an event trigger whose action throws is a failed instance, not a refusal", async () => {
      await startRouter();
      const instance = await spawnBy(Boom.create({}), "explodes");
      await until(() => recorded(instance.pipelineId).status === "failed", "the failure");
      await tick();
      expect(await rejections()).toEqual([]);
    });
  });

  test("an action that throws fails the instance and leaves the process alive", async () => {
    await startRouter();
    const instance = await spawnBy(Boom.create({}), "explodes");

    await until(
      () => recorded(instance.pipelineId).status === "failed",
      "the instance to be recorded failed",
    );
    expect(warn.mock.calls.flat().join("\n")).toContain("action blew up");

    // The router keeps routing: a later trigger still spawns.
    expect((await trigger("feat-a")).status).toBe("running");
  });

  test("a dispatch that rejects fails the instance rather than the process", async () => {
    await startRouter();
    const instance = await spawnBy(Rogue.create({}), "rogue");

    await until(
      () => recorded(instance.pipelineId).status === "failed",
      "the instance to be recorded failed",
    );
    expect(warn.mock.calls.flat().join("\n")).toContain("config.tasks");
    expect((await trigger("feat-a")).status).toBe("running");
  });

  test("a dispatch deferred inside an action still carries the scope", async () => {
    await startRouter();
    const instance = await spawnBy(Later.create({}), "deferred");

    await until(
      async () => (await dispatchesFor(instance.pipelineId)).length > 0,
      "the deferred dispatch",
    );
    const [dispatched] = await dispatchesFor(instance.pipelineId);
    expect(dispatched!.pipelineId).toBe(instance.pipelineId);
    expect(dispatched!.origin).toBe("pipeline:deferred");
  });

  test("inline actions get xstate's arguments only", async () => {
    await startRouter();
    await trigger("feat-a");

    expect(inlineActionArgs).toContain("context");
    expect(inlineActionArgs).not.toContain("tasks");
    expect(inlineActionArgs).not.toContain("emit");
  });

  describe("restart", () => {
    const OLD_PIPELINE_ID = "p-old";

    // A previous process's in-flight instance: a dispatch stamped with its
    // pipelineId, and the task it dispatched still pending.
    async function seedInFlight(): Promise<string> {
      const [triggerEvent] = await log.append(
        BranchImplemented.create({ owner: "acme", repo: "web", branch: "feat-old" }),
        { origin: "test" },
      );
      await log.append(
        TaskDispatched.create({
          taskId: "t-old",
          taskType: "rebase",
          input: { owner: "acme", repo: "web", branch: "feat-old" },
        }),
        {
          origin: "pipeline:finishBranch",
          taskId: "t-old",
          pipelineId: OLD_PIPELINE_ID,
          causationId: triggerEvent!.id,
          correlationId: triggerEvent!.correlationId,
        },
      );
      await until(() => board.get("t-old") !== undefined, "the seeded task to fold");
      return triggerEvent!.id;
    }

    test("boot replay marks a pipelineId from history abandoned", async () => {
      const triggerId = await seedInFlight();
      await startRouter();

      const abandoned = recorded(OLD_PIPELINE_ID);
      expect(abandoned.status).toBe("abandoned");
      expect(abandoned.name).toBe("finishBranch");
      expect(abandoned.triggerEventId).toBe(triggerId);
      expect(abandoned.orphanedOutcomes).toEqual([]);
      // The historical trigger event is not replayed into a new actor: nothing
      // is resumed.
      expect(instances()).toHaveLength(1);
    });

    test("an outcome for an abandoned instance is recorded as orphaned", async () => {
      await seedInFlight();
      await startRouter();

      await service.succeed("t-old", { sha: "abc123" });
      await until(
        () => recorded(OLD_PIPELINE_ID).orphanedOutcomes.length > 0,
        "the orphaned outcome to be recorded",
      );

      const abandoned = recorded(OLD_PIPELINE_ID);
      expect(abandoned.status).toBe("abandoned");
      expect(abandoned.orphanedOutcomes).toEqual([
        {
          eventId: expect.any(String),
          type: "Rebased",
          position: expect.any(Number),
          taskId: "t-old",
        },
      ]);
    });

    test("an outcome for a pipelineId with no history at all is still surfaced", async () => {
      await startRouter();
      await log.append(
        Rebased.create({ owner: "acme", repo: "web", branch: "x", sha: "s" }),
        { origin: "server", pipelineId: "p-unheard-of" },
      );

      await until(
        () => instances().some((i) => i.pipelineId === "p-unheard-of"),
        "the orphaned outcome to be recorded",
      );
      const orphan = recorded("p-unheard-of");
      expect(orphan.status).toBe("abandoned");
      expect(orphan.name).toBe(UNKNOWN_PIPELINE_NAME);
      expect(orphan.orphanedOutcomes).toHaveLength(1);
    });
  });

  test("snapshot hands out copies", async () => {
    await startRouter();
    const instance = await trigger("feat-a");

    instances()[0]!.status = "failed";
    instances()[0]!.orphanedOutcomes.push({ eventId: "x", type: "y", position: 1 });

    expect(recorded(instance.pipelineId).status).toBe("running");
    expect(recorded(instance.pipelineId).orphanedOutcomes).toEqual([]);
  });

  test("a duplicate pipeline name is rejected", () => {
    expect(
      () => new PipelineRouter({ log, pipelines: [finishBranch, finishBranch], tasks }),
    ).toThrow(/Duplicate pipeline name/);
  });
});
