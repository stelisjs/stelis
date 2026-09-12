import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { startStubServer, type StubServer } from "../../../test/helpers/stub-server.js";
import { pollWorkflow, reportWorkflow, wait } from "../wait.js";
import { formatIncoming, nextUserMessage, say } from "../say.js";
import { run } from "../run.js";

let stub!: StubServer;
let logged: string[];

beforeEach(async () => {
  stub = await startStubServer();
  logged = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void logged.push(line));
});

afterEach(async () => {
  await stub.close();
  vi.restoreAllMocks();
  delete process.env.STELIS_CHAT_ID;
  delete process.env.STELIS_TASK_ID;
});

const message = { messageId: "m2", chatId: "c1", from: "user" as const, content: "next?", at: "2026-01-01T00:00:00.000Z" };

describe("stelis say", () => {
  test("posts the message for the session named in the environment", async () => {
    process.env.STELIS_CHAT_ID = "c1";
    process.env.STELIS_TASK_ID = "s1";
    stub.reply({ status: 200, body: { messageId: "m1" } });

    await say("hello", { server: stub.url });

    expect(stub.requests).toEqual(["POST /api/chats/c1/say"]);
    expect(logged).toEqual([]);
  });

  test("--wait re-enters on pending until the user's next message, and prints it", async () => {
    stub.reply({ status: 200, body: { messageId: "m1" } }, { status: 200, body: { pending: true } }, { status: 200, body: { message } });

    await say("hello", { chat: "c1", task: "s1", wait: true, server: stub.url });

    expect(stub.requests).toEqual([
      "POST /api/chats/c1/say",
      "GET /api/chats/c1/wait?from=user&taskId=s1",
      "GET /api/chats/c1/wait?from=user&taskId=s1",
    ]);
    expect(logged).toEqual(["next?"]);
  });

  test("--wait alone only waits", async () => {
    stub.reply({ status: 200, body: { message: { ...message, author: { id: "u1", name: "Ann" } } } });
    await say(undefined, { chat: "c1", task: "s1", wait: true, server: stub.url });
    expect(stub.requests).toEqual(["GET /api/chats/c1/wait?from=user&taskId=s1"]);
    expect(logged).toEqual(["Ann: next?"]);
  });

  test("refuses to run without a chat, a session, or anything to do", async () => {
    await expect(say("x", { task: "s1", server: stub.url })).rejects.toThrow(/needs the chat/);
    await expect(say("x", { chat: "c1", server: stub.url })).rejects.toThrow(/speaks for a session/);
    await expect(say(undefined, { chat: "c1", task: "s1", server: stub.url })).rejects.toThrow(/Nothing to say/);
    expect(stub.requests).toEqual([]);
  });

  test("formats an incoming message with its author when there is one", async () => {
    expect(formatIncoming(message)).toBe("next?");
    expect(formatIncoming({ ...message, author: { id: "u1" } })).toBe("u1: next?");
    stub.reply({ status: 200, body: { message } });
    expect(await nextUserMessage(stub.url, "c1", "s1")).toEqual(message);
  });
});

describe("stelis run", () => {
  test("sends the tool with its input and prints the workflow id", async () => {
    stub.reply({ status: 202, body: { commandId: "cmd-1", workflowId: "wf-1" } });
    await run("rebaseFlow", { input: '{"branch":"main"}', chat: "c1", task: "s1", server: stub.url });
    expect(stub.requests).toEqual(["POST /api/chats/c1/tools"]);
    expect(logged).toEqual(["wf-1"]);
  });

  test("prints the zod issues behind rejected input", async () => {
    stub.reply({
      status: 400,
      body: {
        error: {
          code: "invalid_tool_input",
          message: 'Input for tool "rebaseFlow" is invalid.',
          details: [{ path: ["branch"], message: "Invalid input: expected string" }],
        },
      },
    });
    await expect(run("rebaseFlow", { input: "{}", chat: "c1", task: "s1", server: stub.url })).rejects.toThrow(
      /rebaseFlow" is invalid\.\n  branch: Invalid input: expected string/,
    );
  });

  test("needs a workflow name and a session", async () => {
    await expect(run(undefined, { server: stub.url })).rejects.toThrow(/Usage/);
    await expect(run("rebaseFlow", { server: stub.url })).rejects.toThrow(/STELIS_CHAT_ID and STELIS_TASK_ID/);
  });
});

describe("stelis wait on a workflow id", () => {
  const outcome = { workflowId: "wf-1", name: "rebaseFlow", status: "succeeded" as const, result: { branch: "main" } };

  test("pollWorkflow re-enters on pending", async () => {
    stub.reply({ status: 200, body: { pending: true } }, { status: 200, body: outcome });
    expect(await pollWorkflow(stub.url, "wf-1")).toEqual(outcome);
    expect(stub.requests).toEqual(["GET /api/workflows/wf-1/wait", "GET /api/workflows/wf-1/wait"]);
  });

  test("falls back from an unknown task to the workflow wait", async () => {
    stub.reply(
      { status: 404, body: { error: { code: "unknown_task", message: 'Unknown task "wf-1".' } } },
      { status: 200, body: outcome },
    );
    await wait("wf-1", { server: stub.url });
    expect(stub.requests).toEqual(["GET /api/tasks/wf-1/wait", "GET /api/workflows/wf-1/wait"]);
    expect(JSON.parse(logged[0]!)).toEqual({ workflowId: "wf-1", name: "rebaseFlow", result: { branch: "main" } });
  });

  test("an id that is neither is reported once", async () => {
    stub.reply(
      { status: 404, body: { error: { code: "unknown_task", message: 'Unknown task "zz".' } } },
      { status: 404, body: { error: { code: "unknown_workflow", message: "no" } } },
    );
    await expect(wait("zz", { server: stub.url })).rejects.toThrow('No task or workflow instance "zz".');
  });

  test("a failed or abandoned instance is a failure with its reason", () => {
    expect(() => reportWorkflow({ ...outcome, status: "failed", reason: "no branch" })).toThrow(
      "workflow rebaseFlow (wf-1) failed: no branch",
    );
    expect(() => reportWorkflow({ ...outcome, status: "abandoned" })).toThrow(/abandoned: no reason given/);
  });
});
