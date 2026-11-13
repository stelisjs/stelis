import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildEventRegistry, type Envelope } from "../../events/event.js";
import {
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnregisteredRunType,
} from "../errors.js";
import { EventLog } from "../../events/event-log.js";
import {
  RunCompletionRejected,
  RunStarted,
  RunSucceeded,
  stelisEvents,
  StepFailed,
  StepSucceeded,
} from "../../system/stelis-events.js";
import { BOT_SESSION_RUN_TYPE, STEP_RUN_TYPE } from "../../system/stelis-runs.js";
import { RunBoard } from "../run-board.js";
import { RunService } from "../run-service.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";

const registry = buildEventRegistry(stelisEvents);
const STEP_TAGS = { commandId: "c-1", handler: "Rebase", command: "git rebase main" };
const stepResult = z.object({ sha: z.string() });

describe("RunService", () => {
  let log: EventLog;
  let board: RunBoard;
  let service: RunService;

  const start = (
    runId: string,
    options: { runType?: string; tags?: Record<string, unknown> } = {},
  ) =>
    log.append(
      RunStarted.create({
        runId,
        runType: options.runType ?? STEP_RUN_TYPE,
        tags: options.tags ?? STEP_TAGS,
      }),
      { origin: "test", runId },
    );

  async function loggedEvents(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read()) {
      out.push(e);
    }
    return out;
  }

  beforeEach(() => {
    log = new EventLog({ store: new MemoryStore(), registry });
    board = new RunBoard({ log });
    service = new RunService({
      log,
      runBoard: board,
      successSchemaOf: (runId) => (runId === "t-1" ? stepResult : undefined),
    });
  });

  afterEach(() => {
    board.stop();
  });

  describe("list", () => {
    test("lists every run in start order, or the runs of one type", async () => {
      await start("t-1");
      await start("t-2", { runType: BOT_SESSION_RUN_TYPE, tags: { bot: "b", chatId: "c" } });
      await start("t-3");
      await board.start();

      expect(service.list().map((t) => t.runId)).toEqual(["t-1", "t-2", "t-3"]);
      expect(service.list(STEP_RUN_TYPE).map((t) => t.runId)).toEqual(["t-1", "t-3"]);
      expect(service.list("nothing")).toEqual([]);
    });
  });

  describe("inspect", () => {
    beforeEach(async () => {
      await start("t-1");
      await start("t-2");
      await board.start();
    });

    test("describes a per-run success schema as data-only", () => {
      expect(service.inspect("t-1")).toMatchObject({
        runId: "t-1",
        runType: STEP_RUN_TYPE,
        status: "running",
        tags: STEP_TAGS,
        completion: {
          success: {
            event: StepSucceeded.name,
            validationMode: "data_only",
            schema: { required: ["sha"] },
          },
          failure: {
            event: StepFailed.name,
            validationMode: "merged_tags",
            existingTags: STEP_TAGS,
          },
        },
      });
      expect(service.inspect("t-1").completion.success).not.toHaveProperty("existingTags");
    });

    test("describes the type's own schema as merged-tags when the run has none", () => {
      expect(service.inspect("t-2").completion.success).toMatchObject({
        event: StepSucceeded.name,
        validationMode: "merged_tags",
        existingTags: STEP_TAGS,
      });
    });

    test("throws UnknownRun for a run the log has never seen", () => {
      expect(() => service.inspect("t-99")).toThrow(UnknownRun);
    });
  });

  describe("waitForOutcome", () => {
    beforeEach(async () => {
      await start("t-1");
      await board.start();
    });

    test("waiting on an outcome still completing resolves from the completion bridge", async () => {
      const data = { sha: "abc123" };

      const completing = service.succeed("t-1", data);
      expect(board.get("t-1")!.status).toBe("running");
      expect(await service.waitForOutcome("t-1")).toEqual({ status: "succeeded", data });
      await completing;

      await tick();
      expect(await service.waitForOutcome("t-1")).toEqual({ status: "succeeded", data });
    });

    test("a timed-out wait can re-enter and resume", async () => {
      expect(await service.waitForOutcome("t-1", { timeoutMs: 5 })).toEqual({
        status: "timeout",
      });

      const waiting = service.waitForOutcome("t-1");
      await tick();
      await service.succeed("t-1", { sha: "abc123" });
      expect(await waiting).toEqual({ status: "succeeded", data: { sha: "abc123" } });
    });

    test("aborts via signal", async () => {
      const controller = new AbortController();
      const waiting = service.waitForOutcome("t-1", { signal: controller.signal });
      await tick();
      controller.abort(new Error("caller went away"));

      await expect(waiting).rejects.toThrow(/caller went away/);
      expect(service.waiterCount).toBe(0);
    });

    test("an unknown run throws UnknownRun", async () => {
      await expect(service.waitForOutcome("t-99")).rejects.toBeInstanceOf(UnknownRun);
    });
  });

  describe("succeed / fail", () => {
    beforeEach(async () => {
      await start("t-1");
      await board.start();
    });

    test("appends the lifecycle event and the run type's outcome, causation-chained", async () => {
      await service.succeed("t-1", { sha: "abc123" });

      const events = await loggedEvents();
      expect(events.map((e) => e.type)).toEqual([
        RunStarted.name,
        RunSucceeded.name,
        StepSucceeded.name,
      ]);
      const [, succeeded, outcome] = events;
      expect(succeeded!.payload).toEqual({ runId: "t-1", data: { sha: "abc123" } });
      expect(outcome!.payload).toEqual({ sha: "abc123" });
      expect(outcome!.causationId).toBe(succeeded!.id);
      expect(outcome!.correlationId).toBe(succeeded!.correlationId);
    });

    test("fails through the run type's onFail event, merged with the run's tags", async () => {
      await service.fail("t-1", { reason: "conflict" });

      const events = await loggedEvents();
      expect(events.map((e) => e.type).slice(-2)).toEqual(["stelis.RunFailed", StepFailed.name]);
      expect(events.at(-1)!.payload).toEqual({ ...STEP_TAGS, reason: "conflict" });
    });

    test("complete reports a step orphaned once the command that ran it is no longer running", async () => {
      expect(await service.complete("t-1", "fail", { reason: "conflict" })).toEqual({
        runId: "t-1",
        status: "failed",
        orphaned: true,
      });

      const running = new Set(["c-2"]);
      const tracking = new RunService({
        log,
        runBoard: board,
        isCommandRunning: (commandId) => running.has(commandId),
      });
      await start("t-2", { tags: { ...STEP_TAGS, commandId: "c-2" } });
      await start("t-3", { runType: BOT_SESSION_RUN_TYPE, tags: { bot: "b", chatId: "c" } });
      await tick();
      expect(await tracking.complete("t-2", "fail", { reason: "conflict" })).toMatchObject({
        orphaned: false,
      });
      expect(await tracking.complete("t-3", "fail", {})).toMatchObject({ orphaned: false });
    });

    test("double completion is rejected", async () => {
      await service.succeed("t-1", { sha: "abc123" });
      await tick();
      await expect(service.succeed("t-1", { sha: "def456" })).rejects.toBeInstanceOf(
        RunAlreadyTerminal,
      );
    });

    test("invalid data returns the issues, leaves state unchanged, and emits the diagnostic", async () => {
      let caught: unknown;
      try {
        await service.succeed("t-1", {});
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CompletionValidationError);
      expect((caught as CompletionValidationError).issues[0]?.path).toEqual(["sha"]);

      await tick();
      expect(board.get("t-1")!.status).toBe("running");

      const events = await loggedEvents();
      expect(events.some((e) => e.type === RunSucceeded.name)).toBe(false);
      const rejected = events.filter((e) => e.type === RunCompletionRejected.name);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.payload).toMatchObject({ runId: "t-1" });
    });

    test("succeed racing fail completes once with a single lifecycle + outcome", async () => {
      const results = await Promise.allSettled([
        service.succeed("t-1", { sha: "abc123" }),
        service.fail("t-1", { reason: "conflict" }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(RunAlreadyTerminal);

      const events = await loggedEvents();
      expect(
        events.filter((e) => e.type === "stelis.RunSucceeded" || e.type === "stelis.RunFailed"),
      ).toHaveLength(1);
    });

    test("a run of a type Stelis does not ship cannot be completed", async () => {
      await start("t-2", { runType: "rebase", tags: {} });
      await tick();
      await expect(service.succeed("t-2", {})).rejects.toBeInstanceOf(UnregisteredRunType);
    });
  });
});
