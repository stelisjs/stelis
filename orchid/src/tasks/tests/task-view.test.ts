import { describe, expect, test } from "vitest";
import { WORKFLOW_STEP_TASK_TYPE } from "../../orchidTasks.js";
import { commandHint } from "../task-view.js";

describe("commandHint", () => {
  test("names the command that can take the task", () => {
    const task = { taskId: "t-1", status: "pending", input: {} } as const;

    expect(commandHint({ ...task, taskType: "rebase" })).toBe("orchid claim t-1");
    // The ask is the one type a human answers rather than claims.
    expect(commandHint({ ...task, taskType: "orchid.ask" })).toBe("orchid answer t-1");
    // Reserved, but nobody answers a workflow step.
    expect(commandHint({ ...task, taskType: WORKFLOW_STEP_TASK_TYPE })).toBe(
      "orchid claim t-1",
    );
  });
});
