import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import {
  buildCommandRegistry,
  command,
  query,
  type CommandOutcome,
} from "../definitions/command.js";
import { buildEventRegistry, type Envelope } from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import type { Queries } from "../services/queries.js";
import { tool } from "../../bots/definitions/bot.js";
import {
  sendAndAwait,
  sendTool,
  type CommandRouter,
} from "../services/send-command.js";

const Save = command("Save", z.object({ label: z.string().min(1) }));
const Work = command("Work", z.object({}));
const ReadNotes = query("ReadNotes", z.object({ tag: z.string() }));

const untilAborted = (command: Envelope, signal: AbortSignal) =>
  new Promise<CommandOutcome>((resolve) => {
    const pending = () => resolve({ command, status: "pending", caused: [] });
    if (signal.aborted) {
      pending();
    } else {
      signal.addEventListener("abort", pending);
    }
  });

afterEach(() => {
  vi.useRealTimers();
});

function setup(router: Partial<CommandRouter> = {}) {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({}),
    commands: buildCommandRegistry({ Save, Work }),
  });
  const done = (command: Envelope): CommandOutcome => ({
    command,
    status: "done",
    caused: [],
  });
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
  const save = {
    kind: "command" as const,
    type: "Save",
    payload: { label: "x" },
  };
  const signal = new AbortController().signal;

  test("resolves with the handler's outcome", async () => {
    const { log, router } = setup();
    const outcome = await sendAndAwait(
      log,
      router,
      save,
      { origin: "test" },
      signal,
    );
    expect(outcome).toMatchObject({
      status: "done",
      command: { type: "Save" },
    });
  });

  test("is pending when nothing handles the command", async () => {
    const { log, router } = setup({ handles: () => false });
    expect(
      await sendAndAwait(log, router, save, { origin: "test" }, signal),
    ).toMatchObject({
      status: "pending",
    });
    expect(
      await sendAndAwait(log, undefined, save, { origin: "test" }, signal),
    ).toMatchObject({
      status: "pending",
    });
  });

  test("waits however long the handler takes", async () => {
    vi.useFakeTimers();
    const { log, router } = setup({ awaitCommand: untilAborted });
    let settled: CommandOutcome | undefined;
    void sendAndAwait(log, router, save, { origin: "test" }, signal).then(
      (outcome) => (settled = outcome),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBeUndefined();
  });

  test("stops waiting once the caller aborts", async () => {
    const { log, router } = setup({ awaitCommand: untilAborted });
    const controller = new AbortController();
    const waiting = sendAndAwait(
      log,
      router,
      save,
      { origin: "test" },
      controller.signal,
    );
    controller.abort();
    expect((await waiting).status).toBe("pending");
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
      await sendTool(
        { log, router },
        Save,
        { label: "x" },
        { origin: "mcp" },
        signal,
      ),
    ).toEqual({ commandId: expect.any(String), status: "done", caused: [] });
  });

  test("a command tool listed with await false replies pending with its id", async () => {
    const { log, router } = setup();
    const reply = await sendTool(
      { log, router },
      tool(Work, { await: false }),
      {},
      { origin: "mcp" },
      signal,
    );
    expect(reply).toEqual({
      commandId: expect.any(String),
      status: "pending",
      caused: [],
    });
    const [sent] = await Array.fromAsync(log.read({ kinds: ["command"] }));
    expect(reply.commandId).toBe(sent!.id);
    expect(router.awaitCommand).not.toHaveBeenCalled();
  });

  test("a query tool answers with the query's result and appends nothing", async () => {
    const { log, router } = setup();
    const queries = {
      query: vi.fn(async () => ({ notes: ["buy clay"] })),
    } as unknown as Queries;
    expect(
      await sendTool(
        { log, router, queries },
        ReadNotes,
        { tag: "x" },
        { origin: "mcp" },
        signal,
      ),
    ).toEqual({ result: { notes: ["buy clay"] } });
    expect(queries.query).toHaveBeenCalledWith(
      { kind: "query", type: "ReadNotes", payload: { tag: "x" } },
      signal,
    );
    expect(await Array.fromAsync(log.read({ kinds: ["command"] }))).toEqual([]);
    expect(router.awaitCommand).not.toHaveBeenCalled();
  });
});
