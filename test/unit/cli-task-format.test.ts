import { describe, expect, test } from "vitest";
import { commandHint, formatRows, inputSummary } from "../../src/cli/task-format.js";

describe("inputSummary", () => {
  test("shows the short scalars a reader tells two tasks apart by", async () => {
    expect(inputSummary({ repo: "web", attempt: 2, force: false })).toBe(
      `{ repo: "web", attempt: 2, force: false }`,
    );
  });

  test("collapses and cuts a value too long for a line", async () => {
    const summary = inputSummary({ prompt: `Rebase the branch onto main\nand\tresolve conflicts.` });

    expect(summary).toBe(`{ prompt: "Rebase the branch onto main and resolve …" }`);
  });

  test("shows an ask's questions, one level deep", async () => {
    const summary = inputSummary({
      parentTaskId: "t-91",
      questions: { keep: "keep both?", style: "tabs or spaces?" },
    });

    expect(summary).toBe(
      `{ parentTaskId: "t-91", questions: { keep: "keep both?", style: "tabs or spaces?" } }`,
    );
  });

  test("leaves out what a line cannot carry", async () => {
    expect(inputSummary({})).toBe("{}");
    expect(inputSummary({ files: ["a.ts"], nested: { deeper: { still: "x" } } })).toBe("{}");
  });
});

describe("commandHint", () => {
  test("names the command that can take the task", async () => {
    const task = { taskId: "t-1", status: "pending", input: {} } as const;

    expect(commandHint({ ...task, taskType: "rebase" })).toBe("orchid claude t-1");
    // A reserved type is work for a human.
    expect(commandHint({ ...task, taskType: "orchid.ask" })).toBe("orchid answer t-1");
  });
});

describe("formatRows", () => {
  test("aligns every column but the last", async () => {
    expect(formatRows([["TASK", "TYPE", "INPUT"], ["t-1", "rebase", "{}"]])).toEqual([
      "TASK  TYPE    INPUT",
      "t-1   rebase  {}",
    ]);
  });
});
