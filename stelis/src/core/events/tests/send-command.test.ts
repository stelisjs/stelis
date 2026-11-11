import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry, command, query, type CommandOutcome } from "../command.js";
import { buildEventRegistry, type Envelope } from "../event.js";
import { EventLog } from "../event-log.js";
import type { Queries } from "../queries.js";
import { COMMAND_WAIT_MS, sendAndAwait, sendTool, type CommandRouter } from "../send-command.js";

const Save = command("Save", z.object({ label: z.string().min(1) }));
const Work = command("Work", z.object({}));
const ReadNotes = query("ReadNotes", z.object({ tag: z.string() }));

const untilAborted = (command: Envelope, signal: AbortSignal) =>
  new Promise<CommandOutcome>((resolve) =>
    signal.addEventListener("abort", () => resolve({ command, status: "pending", caused: [] })),
  );

afterEach(() => {
  vi.useRealTimers();
});

function setup(router: Partial<CommandRouter> = {}) {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({}),
    commands: buildCommandRegistry({ Save, Work }),
  });
  const done = (command: Envelope): CommandOutcome => ({ command, status: "done", caused: [] });
  return {
    log,
    router: {
      handles: () => true,
      awaitCommand: vi.fn(async (command: Envelope) => done(command)),
      ...router,
    },
  };
}

describe("sendAndAwait", () => {
  const save = { kind: "command" as const, type: "Save", payload: { label: "x" } };

  test("resolves with the handler's outcome", async () => {
    const { log, router } = setup();
    const outcome = await sendAndAwait(log, router, save, { origin: "test" });
    expect(outcome).toMatchObject({ status: "done", command: { type: "Save" } });
  });

  test("is pending when nothing handles the command", async () => {
    const { log, router } = setup({ handles: () => false });
    expect(await sendAndAwait(log, router, save, { origin: "test" })).toMatchObject({
      status: "pending",
    });
    expect(await sendAndAwait(log, undefined, save, { origin: "test" })).toMatchObject({
      status: "pending",
    });
  });

  test("stops waiting once the timeout elapses", async () => {
    const { log, router } = setup({ awaitCommand: untilAborted });
    const outcome = await sendAndAwait(log, router, save, { origin: "test" }, { timeoutMs: 1 });
    expect(outcome.status).toBe("pending");
  });

  test("waits at most two seconds, whatever timeout the caller asks for", async () => {
    expect(COMMAND_WAIT_MS).toBe(2_000);
    vi.useFakeTimers();
    for (const timeoutMs of [undefined, 60_000]) {
      const { log, router } = setup({ awaitCommand: untilAborted });
      let settled: CommandOutcome | undefined;
      void sendAndAwait(log, router, save, { origin: "test" }, { timeoutMs }).then(
        (outcome) => (settled = outcome),
      );
      await vi.advanceTimersByTimeAsync(1_999);
      expect(settled).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled?.status).toBe("pending");
    }
  });
});

describe("sendTool", () => {
  const signal = new AbortController().signal;

  test("refuses input the command's schema rejects, before appending", async () => {
    const { log, router } = setup();
    await expect(
      sendTool({ log, router }, Save, { label: "" }, { origin: "mcp" }, signal),
    ).rejects.toMatchObject({ name: "ToolInputError", tool: "Save" });
    expect(router.awaitCommand).not.toHaveBeenCalled();
  });

  test("a command tool replies with its outcome", async () => {
    const { log, router } = setup();
    expect(
      await sendTool({ log, router }, Save, { label: "x" }, { origin: "mcp" }, signal),
    ).toEqual({ commandId: expect.any(String), status: "done", caused: [] });
  });

  test("a command still running at the bound replies pending with its id", async () => {
    vi.useFakeTimers();
    const { log, router } = setup({ awaitCommand: untilAborted });
    const replying = sendTool({ log, router }, Work, {}, { origin: "mcp" }, signal);
    await vi.advanceTimersByTimeAsync(COMMAND_WAIT_MS);
    const reply = await replying;
    expect(reply).toEqual({ commandId: expect.any(String), status: "pending", caused: [] });
    const [sent] = await Array.fromAsync(log.read({ kinds: ["command"] }));
    expect(reply.commandId).toBe(sent!.id);
  });

  test("a query tool answers with the query's result and appends nothing", async () => {
    const { log, router } = setup();
    const queries = {
      query: vi.fn(async () => ({ notes: ["buy clay"] })),
    } as unknown as Queries;
    expect(
      await sendTool({ log, router, queries }, ReadNotes, { tag: "x" }, { origin: "mcp" }, signal),
    ).toEqual({ result: { notes: ["buy clay"] } });
    expect(queries.query).toHaveBeenCalledWith(
      { kind: "query", type: "ReadNotes", payload: { tag: "x" } },
      signal,
    );
    expect(await Array.fromAsync(log.read({ kinds: ["command"] }))).toEqual([]);
    expect(router.awaitCommand).not.toHaveBeenCalled();
  });
});
