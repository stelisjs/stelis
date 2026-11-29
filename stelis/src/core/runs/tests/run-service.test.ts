import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  buildEventRegistry,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import {
  CommandNotRunning,
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnregisteredRunType,
} from "../errors/run-errors.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  RunCompletionRejected,
  RunStarted,
  RunSucceeded,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../system/definitions/stelis-runs.js";
import { RunBoard } from "../services/run-board.js";
import { RunService } from "../services/run-service.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";

const registry = buildEventRegistry(stelisEvents);
const STEP_TAGS = {
  commandId: "c-1",
  handler: "Rebase",
  command: "git rebase main",
};

describe("RunService", () => {
  let store: MemoryStore;
  let log: EventLog;
  let board: RunBoard;
  let service: RunService;
  let runningCommands: Set<string>;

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
    store = new MemoryStore();
    log = new EventLog({ store, registry });
    board = new RunBoard({ log });
    runningCommands = new Set([STEP_TAGS.commandId]);
    service = new RunService({
      log,
      runBoard: board,
      isCommandRunning: (commandId) => runningCommands.has(commandId),
    });
  });

  afterEach(() => {
    board.stop();
  });

  describe("list", () => {
    test("lists every run in start order, or the runs of one type", async () => {
      await start("t-1");
      await start("t-2", {
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "b", channelId: "c" },
      });
      await start("t-3");
      await board.start();

      expect(service.list().map((t) => t.runId)).toEqual(["t-1", "t-2", "t-3"]);
      expect(service.list(STEP_RUN_TYPE).map((t) => t.runId)).toEqual([
        "t-1",
        "t-3",
      ]);
      expect(service.list("nothing")).toEqual([]);
    });
  });

  describe("inspect", () => {
    beforeEach(async () => {
      await start("t-1");
      await start("t-2");
      await board.start();
    });

    test("describes the success and failure data by its run type's schemas", () => {
      const inspection = service.inspect("t-1");
      expect(inspection).toMatchObject({
        runId: "t-1",
        runType: STEP_RUN_TYPE,
        status: "running",
        tags: STEP_TAGS,
      });
      const contract = {
        schema: expect.objectContaining({ type: "object" }),
        exact: expect.any(Boolean),
        limitations: expect.any(Array),
      };
      expect(inspection.completion).toEqual({
        success: { outcome: "success", ...contract },
        failure: { outcome: "failure", ...contract },
      });
      expect(inspection.completion.failure.schema).toMatchObject({
        properties: {
          exitCode: { type: "number" },
          reason: { type: "string" },
        },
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
      expect(await service.waitForOutcome("t-1")).toEqual({
        status: "succeeded",
        data,
      });
      await completing;

      await tick();
      expect(await service.waitForOutcome("t-1")).toEqual({
        status: "succeeded",
        data,
      });
    });

    test("a wait that starts after the outcome is appended resolves once the board folds it", async () => {
      await service.succeed("t-1", { sha: "abc123" });

      expect(await service.waitForOutcome("t-1")).toEqual({
        status: "succeeded",
        data: { sha: "abc123" },
      });
      expect(service.waiterCount).toBe(0);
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
      const waiting = service.waitForOutcome("t-1", {
        signal: controller.signal,
      });
      await tick();
      controller.abort(new Error("caller went away"));

      await expect(waiting).rejects.toThrow(/caller went away/);
      expect(service.waiterCount).toBe(0);
    });

    test("an unknown run throws UnknownRun", async () => {
      await expect(service.waitForOutcome("t-99")).rejects.toBeInstanceOf(
        UnknownRun,
      );
    });
  });

  describe("succeed / fail", () => {
    beforeEach(async () => {
      await start("t-1");
      await board.start();
    });

    test("a success appends stelis.RunSucceeded and nothing else", async () => {
      await service.succeed("t-1", { sha: "abc123" });

      const events = await loggedEvents();
      expect(events.map((e) => e.type)).toEqual([
        RunStarted.name,
        RunSucceeded.name,
      ]);
      const [started, succeeded] = events;
      expect(succeeded!.payload).toEqual({
        runId: "t-1",
        data: { sha: "abc123" },
      });
      expect(succeeded!.correlationId).toBe(started!.correlationId);
    });

    test("a failure appends stelis.RunFailed and nothing else", async () => {
      await service.fail("t-1", { exitCode: 1, reason: "conflict" });

      const events = await loggedEvents();
      expect(events.map((e) => e.type)).toEqual([
        RunStarted.name,
        "stelis.RunFailed",
      ]);
      expect(events.at(-1)!.payload).toEqual({
        runId: "t-1",
        data: { exitCode: 1, reason: "conflict" },
      });
    });

    test("a bot session completes with one event, and its failure's stopped must be a boolean", async () => {
      await start("s-1", {
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "b", channelId: "c" },
      });
      await start("s-2", {
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "b", channelId: "c" },
      });
      await tick();

      await expect(
        service.fail("s-1", { stopped: "yes" }),
      ).rejects.toBeInstanceOf(CompletionValidationError);
      await service.fail("s-1", {
        exitCode: 143,
        reason: "Stopped.",
        stopped: true,
      });
      await service.succeed("s-2", { exitCode: 0 });

      const completions = (await loggedEvents()).filter((e) =>
        ["s-1", "s-2"].includes(e.runId ?? ""),
      );
      expect(completions.map((e) => e.type)).toEqual([
        RunStarted.name,
        RunStarted.name,
        RunCompletionRejected.name,
        "stelis.RunFailed",
        RunSucceeded.name,
      ]);
    });

    test("complete records the outcome of a step whose command is running, and of a run no command started", async () => {
      await start("t-2", {
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "b", channelId: "c" },
      });
      await tick();

      expect(
        await service.complete("t-1", "fail", { reason: "conflict" }),
      ).toEqual({ runId: "t-1", status: "failed" });
      expect(await service.complete("t-2", "success", {})).toEqual({
        runId: "t-2",
        status: "succeeded",
      });
    });

    test("complete refuses a step once the command that started it is no longer running", async () => {
      runningCommands.clear();

      await expect(
        service.complete("t-1", "success", { sha: "abc123" }),
      ).rejects.toBeInstanceOf(CommandNotRunning);

      await tick();
      expect(board.get("t-1")!.status).toBe("running");
      expect((await loggedEvents()).map((e) => e.type)).toEqual([
        RunStarted.name,
      ]);
    });

    test("double completion is rejected", async () => {
      await service.succeed("t-1", { sha: "abc123" });
      await tick();
      await expect(
        service.succeed("t-1", { sha: "def456" }),
      ).rejects.toBeInstanceOf(RunAlreadyTerminal);
    });

    test("invalid data returns the issues, leaves state unchanged, and emits the diagnostic", async () => {
      let caught: unknown;
      try {
        await service.fail("t-1", { exitCode: "two", reason: 3 });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CompletionValidationError);
      expect(
        (caught as CompletionValidationError).issues.map((issue) => issue.path),
      ).toEqual([["exitCode"], ["reason"]]);

      await tick();
      expect(board.get("t-1")!.status).toBe("running");

      const events = await loggedEvents();
      expect(events.some((e) => e.type === "stelis.RunFailed")).toBe(false);
      const rejected = events.filter(
        (e) => e.type === RunCompletionRejected.name,
      );
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.payload).toMatchObject({ runId: "t-1" });
    });

    test("a second completion is refused before its board has folded the first", async () => {
      const otherLog = new EventLog({ store, registry });
      const otherBoard = new RunBoard({ log: otherLog });
      await otherBoard.start();
      const other = new RunService({
        log: otherLog,
        runBoard: otherBoard,
        isCommandRunning: () => true,
      });

      await service.succeed("t-1", { sha: "abc123" });
      expect(otherBoard.get("t-1")!.status).toBe("running");
      const refused = other.fail("t-1", { reason: "conflict" });

      await expect(refused).rejects.toBeInstanceOf(RunAlreadyTerminal);
      await expect(refused).rejects.toMatchObject({ status: "succeeded" });
      otherBoard.stop();
    });

    test("succeed racing fail completes once, with a single completion event", async () => {
      const results = await Promise.allSettled([
        service.succeed("t-1", { sha: "abc123" }),
        service.fail("t-1", { reason: "conflict" }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        RunAlreadyTerminal,
      );

      const events = await loggedEvents();
      expect(
        events.filter(
          (e) =>
            e.type === "stelis.RunSucceeded" || e.type === "stelis.RunFailed",
        ),
      ).toHaveLength(1);
    });

    test("a run of a type Stelis does not ship cannot be completed", async () => {
      await start("t-2", { runType: "rebase", tags: {} });
      await tick();
      await expect(service.succeed("t-2", {})).rejects.toBeInstanceOf(
        UnregisteredRunType,
      );
    });
  });
});
