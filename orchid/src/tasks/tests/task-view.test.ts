import { describe, expect, test } from "vitest";
import { commandHint } from "../task-view.js";

describe("commandHint", () => {
  test("names the command that can take the task", () => {
    const task = { taskId: "t-1", status: "pending", input: {} } as const;

    expect(commandHint({ ...task, taskType: "rebase" })).toBe("orchid claim t-1");
    // A reserved type is work for a human.
    expect(commandHint({ ...task, taskType: "orchid.ask" })).toBe("orchid answer t-1");
  });
});
