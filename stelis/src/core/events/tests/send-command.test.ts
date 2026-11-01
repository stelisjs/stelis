import { describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryStore } from "../../../testing/memory-store.js";
import { defineWorkflow } from "../../runs/workflow.js";
import { buildCommandRegistry, command, type CommandOutcome } from "../command.js";
import { buildEventRegistry, type Envelope } from "../event.js";
import { EventLog } from "../event-log.js";
import { sendAndAwait, sendTool, type CommandRouter } from "../send-command.js";

const Save = command("Save", z.object({ label: z.string().min(1) }));
const Work = command("Work", z.object({}));
const work = defineWorkflow({ name: "work", trigger: Work, async handler() {} });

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
      instanceFor: vi.fn(async () => ({ workflowId: "w-1" })),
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
    const { log, router } = setup({
      awaitCommand: (command, signal) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () =>
            resolve({ command, status: "pending", caused: [] }),
          ),
        ),
    });
    const outcome = await sendAndAwait(log, router, save, { origin: "test" }, { timeoutMs: 1 });
    expect(outcome.status).toBe("pending");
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

  test("a command tool replies with its outcome, a workflow tool with its instance", async () => {
    const { log, router } = setup();
    expect(
      await sendTool({ log, router }, Save, { label: "x" }, { origin: "mcp" }, signal),
    ).toMatchObject({
      commandId: expect.any(String),
      status: "done",
    });
    expect(await sendTool({ log, router }, work, {}, { origin: "mcp" }, signal)).toEqual({
      commandId: expect.any(String),
      workflowId: "w-1",
    });
  });
});
