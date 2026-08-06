import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { startStubServer, type StubServer } from "../../../test/helpers/stub-server.js";
import { pollOutcome, reportOutcome } from "../wait.js";

let stub!: StubServer;

const unknownTask = {
  status: 404,
  body: { error: { code: "unknown_task", message: `Unknown task "t-1".` } },
};
const answered = {
  status: 200,
  body: { status: "succeeded", data: { answers: { keep: "yes, keep both" } } },
};

beforeEach(async () => {
  stub = await startStubServer();
});

afterEach(async () => {
  await stub.close();
  vi.restoreAllMocks();
});

describe("pollOutcome", () => {
  // The endpoint answers 204 when its own wait elapses, which is how a long poll
  // survives whatever sits between the two: the client re-enters, and an answer
  // given in between is still waiting for it.
  test("re-enters on a 204 until the outcome lands", async () => {
    stub.reply({ status: 204 }, { status: 204 }, answered);

    const outcome = await pollOutcome(stub.url, "t-1");

    expect(outcome).toEqual({ status: "succeeded", data: { answers: { keep: "yes, keep both" } } });
    expect(stub.requests).toEqual(Array(3).fill("GET /api/tasks/t-1/wait"));
  });

  test("gives the board's fold time to catch up on a task just dispatched", async () => {
    stub.reply(unknownTask, unknownTask, answered);

    const outcome = await pollOutcome(stub.url, "t-1", { unknownGraceMs: 5_000 });

    expect(outcome.status).toBe("succeeded");
  });

  test("gives up once the grace is spent, rather than polling a task that is not there", async () => {
    stub.reply(unknownTask);

    await expect(pollOutcome(stub.url, "t-1", { unknownGraceMs: 100 })).rejects.toThrow(
      `Unknown task "t-1".`,
    );
  });

  // Nothing was dispatched behind this call, and the board is replayed in full
  // before the server answers anything — so the task is simply not there.
  test("reports an unknown task at once when no grace is given", async () => {
    stub.reply(unknownTask);

    await expect(pollOutcome(stub.url, "t-1")).rejects.toThrow(`Unknown task "t-1".`);
    expect(stub.requests).toHaveLength(1);
  });
});

describe("reportOutcome", () => {
  test("prints the answers under the keys they were asked with", () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});

    reportOutcome("t-1", { status: "succeeded", data: { answers: { keep: "yes", style: "tabs" } } });

    expect(printed.mock.calls.flat()).toEqual(["keep: yes", "style: tabs"]);
  });

  // `wait` takes any task id, and another task's outcome has no shape it knows.
  test("prints a non-ask outcome as the data it is", () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});

    reportOutcome("t-1", { status: "succeeded", data: { sha: "abc123" } });

    expect(printed.mock.calls.flat().join("")).toContain(`"sha": "abc123"`);
  });

  test("fails with the reason, since nothing is coming", () => {
    expect(() =>
      reportOutcome("t-1", {
        status: "failed",
        data: { reason: `Task "t-91" succeeded before the questions were answered.` },
      }),
    ).toThrow("before the questions were answered");

    expect(() => reportOutcome("t-1", { status: "failed", data: {} })).toThrow("no reason given");
  });
});
