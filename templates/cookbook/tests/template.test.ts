import { expect, test, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { testLog } from "stelisjs/testing";
import {
  TaskDispatched,
  WorkflowFailed,
  WORKFLOW_STEP_TASK_TYPE,
  type Execute,
  type WorkflowContext,
} from "stelisjs";
import { ChangeTemplate, WorkflowStatus } from "../commands/commands.ts";
import { changeTemplate } from "../workflows/template.ts";
import { workflowStatus } from "../handlers/status.ts";

const result = {
  summary: "Added recipe search.",
  files: ["ui/cookbook/Book.tsx"],
  restartRequired: false,
};
const log = testLog();
function setup() {
  const execute = vi
    .fn<Execute>()
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce({ exitCode: 0 });
  const context: WorkflowContext = {
    fold: async (_reducer, initial) => initial,
    emit: vi.fn(),
    execute: execute as Execute,
    tasks: {},
    signal: new AbortController().signal,
    workflowId: "change",
  };
  return { execute, context };
}

test("runs a coding worker in the template root and waits for verification before succeeding", async () => {
  const { execute, context } = setup();
  let verified!: (value: { exitCode: number }) => void;
  execute
    .mockReset()
    .mockResolvedValueOnce(result)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          verified = resolve;
        }),
    );
  const completed = vi.fn();
  const pending = changeTemplate
    .handler(log(ChangeTemplate.create({ request: "Add recipe search" })), context)
    .then(completed);
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(completed).not.toHaveBeenCalled();
  const worker = execute.mock.calls[0]![0];
  const checks = execute.mock.calls[1]![0];
  expect(worker.cwd).toBe(fileURLToPath(new URL("../", import.meta.url)));
  expect(checks.cwd).toBe(worker.cwd);
  const command =
    typeof worker.command === "function"
      ? await worker.command({ taskId: "coder" })
      : worker.command;
  expect(command).toContain("--session-id coder");
  expect(command).toContain("Read,Glob,Grep,Edit,Write,Bash,mcp__stelis");
  expect(command).toContain("Add recipe search");
  expect(command).toContain("Always communicate in English, regardless of the cookbook language.");
  expect(command).not.toContain("Saved language code:");
  expect(checks.command).toBe("pnpm exec tsc --project tsconfig.json && pnpm exec vitest run");
  verified({ exitCode: 0 });
  await pending;
  expect(completed).toHaveBeenCalledWith({
    ...result,
    checks: ["pnpm exec tsc --project tsconfig.json", "pnpm exec vitest run"],
  });
  expect(context.emit).not.toHaveBeenCalled();
});

test.each(["worker", "invalid result", "checks"])(
  "propagates %s failure without reporting completion",
  async (failure) => {
    const { execute, context } = setup();
    execute.mockReset();
    if (failure === "worker") execute.mockRejectedValueOnce(new Error("Worker failed"));
    else if (failure === "invalid result") execute.mockResolvedValueOnce({ summary: "" });
    else execute.mockResolvedValueOnce(result).mockRejectedValueOnce(new Error("Typecheck failed"));
    await expect(
      changeTemplate.handler(log(ChangeTemplate.create({ request: "Add search" })), context),
    ).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(failure === "checks" ? 2 : 1);
    expect(context.emit).not.toHaveBeenCalled();
  },
);

test("recovers template worker and verification failures only for the requesting chat", async () => {
  const { context } = setup();
  const events = [
    log(
      TaskDispatched.create({
        taskId: "coder",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "changeTemplate" },
      }),
      { workflowId: "change", correlationId: "chat" },
    ),
    log(
      TaskDispatched.create({
        taskId: "checks",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "changeTemplate" },
      }),
      { workflowId: "change", correlationId: "chat" },
    ),
    log(
      WorkflowFailed.create({
        workflowId: "change",
        name: "changeTemplate",
        reason: "Typecheck failed",
      }),
      { correlationId: "chat" },
    ),
    log(
      WorkflowFailed.create({ workflowId: "other", name: "changeTemplate", reason: "Unrelated" }),
      { correlationId: "other" },
    ),
  ];
  context.fold = async (reducer, initial) => events.reduce(reducer, initial);
  const status = await workflowStatus.handler(
    log(WorkflowStatus.create({}), { correlationId: "chat" }),
    context,
  );
  expect(status!.workflows).toEqual([
    {
      workflowId: "change",
      name: "changeTemplate",
      taskId: "checks",
      status: "failed",
      reason: "Typecheck failed",
    },
  ]);
});
