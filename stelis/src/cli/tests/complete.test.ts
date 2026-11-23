import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  startStubServer,
  type StubServer,
} from "../../../test/helpers/stub-server.js";
import { complete, parseData } from "../complete.js";

describe("parseData", () => {
  test("takes the outcome's fields, and no --data as no fields", () => {
    expect(parseData(`{"sha": "abc123", "conflicts": 2}`)).toEqual({
      sha: "abc123",
      conflicts: 2,
    });
    expect(parseData(undefined)).toEqual({});
  });

  test("reports JSON the shell mangled as the parse failure it is", () => {
    expect(() => parseData(`{sha: abc123}`)).toThrow("not valid JSON");
  });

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

  const succeed = () => complete("success", { run: "t-1", server: stub.url });

  test("says the run succeeded once the server records it", async () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});
    stub.reply({ status: 200, body: { runId: "t-1", status: "succeeded" } });

    await succeed();

    expect(printed.mock.calls.flat().join("\n")).toBe("t-1 succeeded");
  });

  test("fails with the server's refusal when the step's command has ended", async () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});
    const message = `Run "t-1" cannot be completed: command "c-1", whose handler started it, is no longer running.`;
    stub.reply({
      status: 409,
      body: { error: { code: "command_not_running", message } },
    });

    await expect(succeed()).rejects.toThrow(message);
    expect(printed).not.toHaveBeenCalled();
  });

  test("names the fields the outcome schema rejected", async () => {
    stub.reply({
      status: 400,
      body: {
        error: {
          code: "invalid_completion_data",
          message: `Completion data for run "t-1" is invalid.`,
          details: [
            { path: ["sha"], message: "Invalid input: expected string" },
          ],
        },
      },
    });

    await expect(succeed()).rejects.toThrow(
      "sha: Invalid input: expected string",
    );
  });
});
