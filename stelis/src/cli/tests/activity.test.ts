import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { startStubServer, type StubServer } from "../../../test/helpers/stub-server.js";
import { activity, describeToolCall } from "../activity.js";

let stub: StubServer;

beforeEach(async () => {
  stub = await startStubServer();
  vi.stubEnv("STELIS_CHAT_ID", "c1");
  vi.stubEnv("STELIS_RUN_ID", "s1");
  stub.reply({ status: 200, body: { shown: true } });
});

afterEach(async () => {
  await stub.close();
  vi.unstubAllEnvs();
});

const hook = (input: unknown) => Readable.from([JSON.stringify(input)]);

describe("stelis activity", () => {
  test("shows the text for the session named in the environment, and --clear takes it down", async () => {
    await activity("  Searching the web ", { server: stub.url });
    await activity(undefined, { clear: true, server: stub.url });
    expect(stub.requests).toEqual(["POST /api/chats/c1/activity", "POST /api/chats/c1/activity"]);
  });

  test("explicit session arguments override the environment", async () => {
    await activity("Reading", { chat: "other", run: "s2", server: stub.url });
    expect(stub.requests).toEqual(["POST /api/chats/other/activity"]);
  });

  test("refuses to run without a session, without text, or with text to clear", async () => {
    vi.stubEnv("STELIS_RUN_ID", "");
    await expect(activity("Reading", { server: stub.url })).rejects.toThrow(/--chat and --run/);
    vi.stubEnv("STELIS_RUN_ID", "s1");
    await expect(activity(undefined, { server: stub.url })).rejects.toThrow(/Nothing to show/);
    await expect(activity("  ", { server: stub.url })).rejects.toThrow(/Nothing to show/);
    await expect(activity("x", { clear: true, server: stub.url })).rejects.toThrow(/--clear/);
    expect(stub.requests).toEqual([]);
  });

  test("--from-hook shows a PreToolUse call, clears on PostToolUse and ignores other hooks", async () => {
    await activity(undefined, {
      fromHook: true,
      server: stub.url,
      stdin: hook({
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "npm test" },
      }),
    });
    await activity(undefined, {
      fromHook: true,
      server: stub.url,
      stdin: hook({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: {} }),
    });
    await activity(undefined, {
      fromHook: true,
      server: stub.url,
      stdin: hook({ hook_event_name: "Stop" }),
    });
    expect(stub.requests).toEqual(["POST /api/chats/c1/activity", "POST /api/chats/c1/activity"]);
    await expect(
      activity(undefined, { fromHook: true, server: stub.url, stdin: Readable.from(["nope"]) }),
    ).rejects.toThrow(/JSON on stdin/);
  });

  test("a refused status reaches the hook", async () => {
    stub.reply({
      status: 404,
      body: { error: { code: "unknown_chat", message: "No chat c1" } },
    });
    await expect(activity("Reading", { server: stub.url })).rejects.toThrow("No chat c1");
  });
});

describe("describeToolCall", () => {
  test("names the tool and its most telling argument", () => {
    expect(describeToolCall("Bash", { command: "npm  test\n--watch" })).toBe(
      "Bash: npm test --watch",
    );
    expect(describeToolCall("Read", { file_path: "/repo/src/a.ts" }, "/repo")).toBe(
      "Read: src/a.ts",
    );
    expect(describeToolCall("Read", { file_path: "/elsewhere/a.ts" }, "/repo")).toBe(
      "Read: /elsewhere/a.ts",
    );
    expect(describeToolCall("Grep", { pattern: "todo", path: "src" })).toBe("Grep: todo");
    expect(describeToolCall("WebSearch", { query: "lasagna" })).toBe("WebSearch: lasagna");
    expect(describeToolCall("Task", { description: "Find usages", prompt: "..." })).toBe(
      "Task: Find usages",
    );
  });

  test("drops the MCP server prefix and copes with inputs that say nothing", () => {
    expect(describeToolCall("mcp__stelis__AddRecipe", { recipe: { name: "Soup" } })).toBe(
      "AddRecipe",
    );
    expect(describeToolCall("mcp__claude-in-chrome__navigate", { url: "https://a.test" })).toBe(
      "navigate: https://a.test",
    );
    expect(describeToolCall("Bash", undefined)).toBe("Bash");
    expect(describeToolCall("Bash", { command: "   " })).toBe("Bash");
  });

  test("keeps the detail to one short line", () => {
    const long = "x".repeat(100);
    const shown = describeToolCall("Bash", { command: long });
    expect(shown).toHaveLength("Bash: ".length + 80);
    expect(shown.endsWith("…")).toBe(true);
  });
});
