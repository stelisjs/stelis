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
import { nextUserMessage, say } from "../say.js";
import { run } from "../run.js";

let stub!: StubServer;
let logged: string[];

beforeEach(async () => {
  stub = await startStubServer();
  logged = [];
  vi.spyOn(console, "log").mockImplementation(
    (line: string) => void logged.push(line),
  );
});

afterEach(async () => {
  await stub.close();
  vi.restoreAllMocks();
  delete process.env.STELIS_CHAT_ID;
  delete process.env.STELIS_RUN_ID;
});

const message = {
  messageId: "m2",
  chatId: "c1",
  from: "user" as const,
  content: "next?",
  at: "2026-01-01T00:00:00.000Z",
};

describe("stelis say", () => {
  test("posts the message for the session named in the environment", async () => {
    process.env.STELIS_CHAT_ID = "c1";
    process.env.STELIS_RUN_ID = "s1";
    stub.reply({ status: 202, body: {} });

    await say("hello", { server: stub.url });

    expect(stub.requests).toEqual(["POST /api/chats/c1/say"]);
    expect(logged).toEqual([]);
  });

  test("--wait re-enters on pending until the user's next message, and prints it", async () => {
    stub.reply(
      { status: 202, body: {} },
      { status: 200, body: { pending: true } },
      { status: 200, body: { message } },
    );

    await say("hello", { chat: "c1", run: "s1", wait: true, server: stub.url });

    expect(stub.requests).toEqual([
      "POST /api/chats/c1/say",
      "GET /api/chats/c1/wait?from=user&runId=s1",
      "GET /api/chats/c1/wait?from=user&runId=s1",
    ]);
    expect(logged).toEqual(["next?"]);
  });

  test("--wait prints attachment messages as JSON including local paths", async () => {
    const withFile = {
      ...message,
      content: "",
      attachments: [
        {
          attachmentId: "0195f973-1e61-7abc-9def-0123456789ab",
          filename: "notes.txt",
          mediaType: "text/plain",
          size: 5,
          path: "/project/.stelis/uploads/0195f973-1e61-7abc-9def-0123456789ab",
        },
      ],
    };
    stub.reply({ status: 200, body: { message: withFile } });
    await say(undefined, {
      chat: "c1",
      run: "s1",
      wait: true,
      server: stub.url,
    });
    expect(JSON.parse(logged[0])).toEqual(withFile);
  });

  test("--wait alone only waits", async () => {
    stub.reply({
      status: 200,
      body: { message },
    });
    await say(undefined, {
      chat: "c1",
      run: "s1",
      wait: true,
      server: stub.url,
    });
    expect(stub.requests).toEqual([
      "GET /api/chats/c1/wait?from=user&runId=s1",
    ]);
    expect(logged).toEqual(["next?"]);
  });

  test("refuses to run without a chat, a session, or anything to do", async () => {
    await expect(say("x", { run: "s1", server: stub.url })).rejects.toThrow(
      /needs the chat/,
    );
    await expect(say("x", { chat: "c1", server: stub.url })).rejects.toThrow(
      /speaks for a session/,
    );
    await expect(
      say(undefined, { chat: "c1", run: "s1", server: stub.url }),
    ).rejects.toThrow(/Nothing to say/);
    expect(stub.requests).toEqual([]);
  });

  test("returns the next user message", async () => {
    stub.reply({ status: 200, body: { message } });
    expect(await nextUserMessage(stub.url, "c1", "s1")).toEqual(message);
  });
});

describe("stelis run", () => {
  test("sends the tool with its input and prints the reply", async () => {
    stub.reply({
      status: 202,
      body: { commandId: "cmd-1", status: "pending" },
    });
    await run("Rebase", {
      input: '{"branch":"main"}',
      chat: "c1",
      run: "s1",
      server: stub.url,
    });
    expect(stub.requests).toEqual(["POST /api/chats/c1/tools"]);
    expect(logged).toEqual(['{"commandId":"cmd-1","status":"pending"}']);
  });

  test("prints the zod issues behind rejected input", async () => {
    stub.reply({
      status: 400,
      body: {
        error: {
          code: "invalid_tool_input",
          message: 'Input for tool "Rebase" is invalid.',
          details: [
            { path: ["branch"], message: "Invalid input: expected string" },
          ],
        },
      },
    });
    await expect(
      run("Rebase", { input: "{}", chat: "c1", run: "s1", server: stub.url }),
    ).rejects.toThrow(
      /Rebase" is invalid\.\n {2}branch: Invalid input: expected string/,
    );
  });

  test("needs a tool name and a session", async () => {
    await expect(run(undefined, { server: stub.url })).rejects.toThrow(/Usage/);
    await expect(run("Rebase", { server: stub.url })).rejects.toThrow(
      /STELIS_CHAT_ID and STELIS_RUN_ID/,
    );
  });
});
