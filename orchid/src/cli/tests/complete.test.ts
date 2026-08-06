import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { startStubServer, type StubServer } from "../../../test/helpers/stub-server.js";
import { complete, parseData } from "../complete.js";

describe("parseData", () => {
  test("takes the outcome's fields, and no --data as no fields", () => {
    expect(parseData(`{"sha": "abc123", "conflicts": 2}`)).toEqual({ sha: "abc123", conflicts: 2 });
    expect(parseData(undefined)).toEqual({});
  });

  test("reports JSON the shell mangled as the parse failure it is", () => {
    expect(() => parseData(`{sha: abc123}`)).toThrow("not valid JSON");
  });

  // An outcome is fields merged over the task's input, so anything else could
  // only be rejected less clearly by the schema.
  test("refuses data that is not an object of fields", () => {
    expect(() => parseData(`["abc123"]`)).toThrow("an array");
    expect(() => parseData(`"abc123"`)).toThrow("a string");
    expect(() => parseData("null")).toThrow("null");
  });
});

describe("complete", () => {
  let stub!: StubServer;

  beforeEach(async () => {
    stub = await startStubServer();
  });

  afterEach(async () => {
    await stub.close();
    vi.restoreAllMocks();
  });

  // Checkpointing off: what the server answers a completion with is the subject
  // here, and the suite runs inside a git repository of its own.
  const succeed = () =>
    complete("success", { task: "t-1", server: stub.url, codeCheckpoint: "false" });

  test("says when the outcome reached no live pipeline", async () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});
    stub.reply({ status: 200, body: { orphaned: true } });

    await succeed();

    const output = printed.mock.calls.flat().join("\n");
    expect(output).toContain("t-1 succeeded");
    // The work is recorded either way — what is lost is the pipeline that was
    // waiting for it.
    expect(output).toContain("orphaned outcome");
  });

  // The task is untouched by a rejected completion, so the issues are what the
  // agent needs to correct its `--data` and try again.
  test("names the fields the outcome schema rejected", async () => {
    stub.reply({
      status: 400,
      body: {
        error: {
          code: "invalid_completion_data",
          message: `Completion data for task "t-1" is invalid.`,
          details: [{ path: ["sha"], message: "Invalid input: expected string" }],
        },
      },
    });

    await expect(succeed()).rejects.toThrow("sha: Invalid input: expected string");
  });
});
