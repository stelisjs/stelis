import { existsSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { dispatch, expectProjection, expectRejected, steps, type TestStep } from "stelisjs/testing";
import { CreateTask, ImplementTask, ReadRepository } from "../commands/commands.ts";
import { tasks } from "../events/projection.ts";
import { git } from "../git/git.ts";
import { workshop } from "../config.ts";

describe("a task", () => {
  it("implements its prompt with claude in its own worktree", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateTask, { taskId: "task-1" });
    await dispatch(ImplementTask, { taskId: "task-1", prompt: "Add a login page\n\nWith email." });

    expectProjection(tasks, {
      tasks: {
        "task-1": {
          status: "done",
          title: "Add a login page",
          branch: "task/task-1-add-a-login-page",
          exitCode: 0,
        },
      },
    });
    const [step] = ran;
    expect(step?.command).toBe("claude 'Add a login page\n\nWith email.'");
    expect(step?.cwd).toBe(`${workshop.worktreeRoot}/task-1-add-a-login-page`);
    expect(existsSync(step!.cwd!)).toBe(true);
    expect((await git(step!.cwd!, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(
      "task/task-1-add-a-login-page",
    );
  });

  it("is implemented once", async () => {
    steps(() => ({}));
    await dispatch(CreateTask, { taskId: "task-2" });
    await dispatch(ImplementTask, { taskId: "task-2", prompt: "Once" });
    await expectRejected(ImplementTask, { taskId: "task-2", prompt: "Twice" }, /already/);
  });

  it("records a failed run's exit code", async () => {
    steps(() => {
      throw new Error("exit 1");
    });
    await dispatch(CreateTask, { taskId: "task-3" });
    await dispatch(ImplementTask, { taskId: "task-3", prompt: "Fail" });
    expectProjection(tasks, { tasks: { "task-3": { status: "done", reason: "exit 1" } } });
  });
});

describe("the repository", () => {
  it("lists the trunk's commits", async () => {
    const repository = await dispatch(ReadRepository, {});
    expect(basename(repository.path)).toBe("app");
    expect(repository.mainBranch).toBe("main");
    expect(repository.commits.map((commit) => commit.subject)).toEqual(["Start"]);
  });
});
