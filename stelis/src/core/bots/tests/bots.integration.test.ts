import { uuidv7 } from "uuidv7";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { STELIS_MCP_PROTOCOL_VERSION } from "../../../adapters/mcp/tools.js";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vite-plus/test";
import { Pool } from "pg";
import {
  killSpawned,
  startServer,
  stopCli,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../../test/helpers/cli.js";
import type { ChatMessage } from "../bot.js";
import type { ChatSummary } from "../chat-service.js";
import type { Envelope } from "../../events/event.js";

const { name: testDb, url: testUrl } = testDatabase("bots_test");
const projectDir = fileURLToPath(new URL("../../../../test/fixtures/bot-project", import.meta.url));

let uploadsDir: string;
let pool!: Pool;
let server: StartedCli | undefined;

beforeAll(async () => {
  await withAdmin(`create database ${testDb}`);
  pool = new Pool({ connectionString: testUrl });
});

afterAll(async () => {
  await pool?.end();
  await withAdmin(`drop database if exists ${testDb} with (force)`);
});

beforeEach(async () => {
  uploadsDir = await mkdtemp(join(tmpdir(), "stelis-bot-uploads-"));
  await pool.query("drop schema public cascade; create schema public");
});

afterEach(async () => {
  if (server !== undefined) {
    await stopCli(server).catch(() => {});
  }
  server = undefined;
  killSpawned();
  await rm(uploadsDir, { recursive: true, force: true });
});

async function startBots(): Promise<StartedCli> {
  server = await startServer(
    { DATABASE_URL: testUrl, STELIS_PORT: "0", STELIS_UPLOADS_DIR: uploadsDir },
    projectDir,
  );
  return server;
}

function url(path: string): string {
  return `http://localhost:${server!.port}${path}`;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url(path), init);
  expect(
    response.ok,
    `${init?.method ?? "GET"} ${path}: ${response.status} ${await response.clone().text()}`,
  ).toBe(true);
  return (await response.json()) as T;
}

async function openChat(bot: string): Promise<string> {
  const { chatId } = await api<{ chatId: string }>(`/api/bots/${bot}/chats`, { method: "POST" });
  return chatId;
}

async function send(chatId: string, content: string): Promise<string> {
  const { messageId } = await api<{ messageId: string }>(`/api/chats/${chatId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  return messageId;
}

async function nextBotMessage(chatId: string, after?: string): Promise<ChatMessage> {
  const query = new URLSearchParams({ from: "bot" });
  if (after !== undefined) {
    query.set("after", after);
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(url(`/api/chats/${chatId}/wait?${query}`));
    const body = (await response.json()) as { message?: ChatMessage; pending?: true };
    if (body.message !== undefined) {
      return body.message;
    }
  }
  throw new Error("No bot message arrived.");
}

async function messages(chatId: string): Promise<ChatMessage[]> {
  return (await api<{ messages: ChatMessage[] }>(`/api/chats/${chatId}/messages`)).messages;
}

async function chat(chatId: string): Promise<ChatSummary> {
  return await api<ChatSummary>(`/api/chats/${chatId}`);
}

test("a command bot answers each message in a fresh session and can read the chat", async () => {
  await startBots();
  const chatId = await openChat("echo");

  const first = await send(chatId, "hello");
  const reply = await nextBotMessage(chatId, first);
  expect(reply.content).toBe("1: hello");

  const second = await send(chatId, "again");
  const secondReply = await nextBotMessage(chatId, second);
  expect(secondReply.content).toBe("3: again");

  const all = await messages(chatId);
  expect(all.map((m) => `${m.from}:${m.content}`)).toEqual([
    "user:hello",
    "bot:1: hello",
    "user:again",
    "bot:3: again",
  ]);
  const { events } = await api<{ events: Envelope[] }>(
    "/api/events?types=stelis.SendBotReply,stelis.ChatMessageSent&kinds=command,event",
  );
  const commands = events.filter((entry) => entry.kind === "command");
  const replies = events.filter((entry) => entry.type === "stelis.ChatMessageSent");
  expect(commands).toHaveLength(2);
  expect(replies).toHaveLength(2);
  for (const sent of replies) {
    expect(commands.find((entry) => entry.id === sent.causationId)).toMatchObject({
      type: "stelis.SendBotReply",
      runId: sent.runId,
      correlationId: chatId,
      payload: { chatId },
    });
  }
}, 45_000);

test("a session that waits receives the next message without exiting", async () => {
  await startBots();
  const chatId = await openChat("waiter");

  const first = await send(chatId, "one");
  const opening = await nextBotMessage(chatId, first);
  expect(opening.content).toBe("got one");

  await expect
    .poll(async () => (await chat(chatId)).waitingForMessage, { timeout: 10_000 })
    .toBe(true);
  expect((await chat(chatId)).status).toBe("running");
  const second = await send(chatId, "two");
  const answer = await nextBotMessage(chatId, opening.messageId);
  expect(answer.content).toBe("then two");
  await expect
    .poll(async () => (await chat(chatId)).waitingForMessage, { timeout: 10_000 })
    .toBe(false);
  expect(second).toBeDefined();
}, 45_000);

test("a session that says it is done is ended and its run succeeds", async () => {
  await startBots();
  const chatId = await openChat("finisher");

  const first = await send(chatId, "one");
  const reply = await nextBotMessage(chatId, first);
  expect(reply.content).toBe("bye one");
  await expect.poll(async () => (await chat(chatId)).status, { timeout: 15_000 }).toBe("idle");

  const runs = await api<{ runs: { runType: string; status: string; result?: unknown }[] }>(
    `/api/runs`,
  );
  const sessions = runs.runs.filter((t) => t.runType === "stelis.bot.session");
  expect(sessions).toHaveLength(1);
  expect(sessions[0]!.status).toBe("succeeded");
  const succeeded = await api<{ events: { payload: Record<string, unknown> }[] }>(
    `/api/events?types=stelis.BotSessionSucceeded`,
  );
  expect(succeeded.events[0]!.payload).toMatchObject({ done: true });
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  expect((await messages(chatId)).filter((message) => message.from === "bot")).toEqual([reply]);

  const second = await send(chatId, "two");
  expect((await nextBotMessage(chatId, second)).content).toBe("bye two");
}, 45_000);

test("a silent session succeeds, then its chat shows a completion notice", async () => {
  await startBots();
  const chatId = await openChat("silent");
  const first = await send(chatId, "one");
  await expect.poll(async () => (await chat(chatId)).status, { timeout: 15_000 }).toBe("idle");
  const reply = await nextBotMessage(chatId, first);
  expect(reply).toMatchObject({
    content: "Session finished",
    notice: "session-finished",
    runId: expect.any(String),
  });
  expect((await messages(chatId)).filter((message) => message.from === "bot")).toEqual([reply]);
}, 45_000);

test("messages queue while a session runs, and stopping it starts the next with all of them", async () => {
  await startBots();
  const chatId = await openChat("stubborn");

  const first = await send(chatId, "one");
  const opening = await nextBotMessage(chatId, first);
  expect(opening.content).toBe("got one");
  const firstRun = (await chat(chatId)).running;
  expect(firstRun).toBeDefined();

  const two = await send(chatId, "two");
  const three = await send(chatId, "three");
  await expect
    .poll(async () => (await chat(chatId)).queuedMessageIds, { timeout: 10_000 })
    .toEqual([two, three]);
  const queued = await chat(chatId);
  expect(queued).toMatchObject({ status: "running", running: firstRun, queued: 2 });

  await api(`/api/chats/${chatId}/stop`, { method: "POST" });
  const answer = await nextBotMessage(chatId, opening.messageId);
  expect(answer.content).toBe("got two+three");
  const summary = await chat(chatId);
  expect(summary.running).toBeDefined();
  expect(summary.running).not.toBe(firstRun);
  expect(summary.queued).toBe(0);
  const runs = await api<{ runs: { runId: string; status: string }[] }>(`/api/runs`);
  expect(runs.runs.find((t) => t.runId === firstRun)?.status).toBe("failed");
}, 45_000);

test("a tool whose handler runs a step answers with its command id, and the command ends in the log", async () => {
  await startBots();
  const chatId = await openChat("runner");

  const reply = await nextBotMessage(chatId, await send(chatId, '{"branch":"main"}'));
  const { commandId, status } = JSON.parse(reply.content.slice("tool: ".length)) as {
    commandId: string;
    status: string;
  };
  expect(["done", "pending"]).toContain(status);
  await expect
    .poll(
      async () =>
        (await api<{ events: Envelope[] }>(`/api/events?causationId=${commandId}`)).events.map(
          (event) => event.type,
        ),
      { timeout: 15_000 },
    )
    .toEqual(expect.arrayContaining(["Rebased", "stelis.CommandHandled"]));
}, 45_000);

test("invalid tool input is refused with the zod issues", async () => {
  await startBots();
  const chatId = await openChat("sleeper");

  await send(chatId, "hold the chat");
  await expect.poll(async () => (await chat(chatId)).status, { timeout: 15_000 }).toBe("running");
  const runId = (await chat(chatId)).running!;

  const response = await fetch(url(`/api/chats/${chatId}/tools`), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId, tool: "Rebase", input: { branch: 7 } }),
  });
  expect(response.status).toBe(400);
  const body = (await response.json()) as {
    error: { code: string; details: { path: string[] }[] };
  };
  expect(body.error.code).toBe("invalid_tool_input");
  expect(body.error.details[0]!.path).toEqual(["branch"]);
}, 45_000);

test("a restart rebuilds chats and messages and abandons a session that was running", async () => {
  await startBots();
  const chatId = await openChat("sleeper");
  await send(chatId, "outlives the restart");
  await expect.poll(async () => (await chat(chatId)).status, { timeout: 15_000 }).toBe("running");

  await stopCli(server!);
  server = undefined;
  await startBots();

  const restored = await chat(chatId);
  expect(restored.chatId).toBe(chatId);
  expect(restored.status).toBe("idle");
  const all = await messages(chatId);
  expect(all.map((m) => `${m.from}:${m.content}`)).toEqual(["user:outlives the restart"]);

  const failed = await api<{ events: { payload: { runId: string } }[] }>(
    `/api/events?types=stelis.BotSessionFailed`,
  );
  expect(failed.events.length).toBeGreaterThanOrEqual(1);
  const runs = await api<{ runs: { runType: string; status: string }[] }>(`/api/runs`);
  const sessions = runs.runs.filter((t) => t.runType === "stelis.bot.session");
  expect(sessions).toHaveLength(1);
  expect(sessions[0]!.status).toBe("failed");
}, 60_000);

test("command builders can read saved settings on the host's actual port before launch and resume", async () => {
  await startBots();
  const chatId = await openChat("localized");
  const first = await nextBotMessage(chatId, await send(chatId, "first turn"));
  expect(first.content).toBe("en");
  await expect.poll(async () => (await chat(chatId)).status).toBe("idle");
  await api("/api/commands?await=1", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "ChangeLanguage", payload: { language: "hr" } }),
  });
  const second = await nextBotMessage(chatId, await send(chatId, "next turn"));
  expect(second.content).toBe("hr");
});

test("a scripted bot gets a command handler result directly from the CLI", async () => {
  await startBots();
  const chatId = await openChat("directRunner");
  const first = await send(chatId, JSON.stringify({ branch: " main " }));
  const reply = await nextBotMessage(chatId, first);
  expect(JSON.parse(reply.content.slice("tool: ".length))).toMatchObject({
    commandId: expect.any(String),
    status: "done",
    result: { branch: "main", saved: true },
    caused: [expect.objectContaining({ type: "Rebased", origin: "handler:SaveBranch" })],
  });
  await expect.poll(() => api("/api/commands")).toEqual({ commands: [] });
});

test("named MCP tools discover schemas and preserve bot session lineage and permissions", async () => {
  await startBots();
  const chatId = await openChat("sleeper");
  await send(chatId, "ready");
  let runId: string | undefined;
  for (let i = 0; i < 200 && !runId; i++) {
    runId = (await chat(chatId)).running;
    if (!runId) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  expect(runId).toBeDefined();
  const client = new Client(
    { name: "bot-command-test", version: "1" },
    {
      versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } },
    },
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url("/mcp")), {
        requestInit: { headers: { "X-Stelis-Chat-Id": chatId, "X-Stelis-Run-Id": runId! } },
      }),
    );
    const listed = (await client.listTools()).tools;
    expect(listed.find((tool) => tool.name === "SaveBranch")?.inputSchema).toMatchObject({
      properties: { branch: { type: "string", minLength: 1 } },
      required: ["branch"],
    });
    const call = (branch: unknown) =>
      client.callTool({
        name: "SaveBranch",
        arguments: { branch },
      });
    const saved = await call(" main ");
    expect(saved.isError, JSON.stringify(saved)).not.toBe(true);
    expect(saved.structuredContent).toMatchObject({
      status: "done",
      result: { branch: "main", saved: true },
      caused: [expect.objectContaining({ type: "Rebased", timestamp: expect.any(String) })],
    });
    const rejected = await call("reject");
    expect(rejected.isError).not.toBe(true);
    expect(rejected.structuredContent).toMatchObject({
      status: "rejected",
      reason: "Branch rejected",
      caused: [],
    });
    expect((await call(7)).isError).toBe(true);
    const events = await api<{
      events: Array<{ type: string; runId?: string; correlationId: string; origin: string }>;
    }>("/api/events?types=SaveBranch&kinds=command");
    expect(
      events.events.some(
        (event) =>
          event.runId === runId && event.correlationId === chatId && event.origin === "bot:sleeper",
      ),
    ).toBe(true);

    const otherChat = await openChat("echo");
    const restricted = new Client(
      { name: "restricted-bot", version: "1" },
      {
        versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } },
      },
    );
    try {
      await restricted.connect(
        new StreamableHTTPClientTransport(new URL(url("/mcp")), {
          requestInit: { headers: { "X-Stelis-Chat-Id": otherChat, "X-Stelis-Run-Id": runId! } },
        }),
      );
      expect((await restricted.listTools()).tools.map((tool) => tool.name)).not.toContain(
        "SaveBranch",
      );
      expect(
        (await restricted.callTool({ name: "Rebase", arguments: { branch: "main" } })).isError,
      ).toBe(true);
    } finally {
      await restricted.close();
    }
  } finally {
    await client.close();
  }
});

async function sendFile(
  chatId: string,
  bytes: string,
  content = "",
  filename = "č$(touch nope);'&.txt",
) {
  const body = new FormData();
  body.append("content", content);
  body.append("files", new Blob([bytes], { type: "text/plain" }), filename);
  return (
    await api<{ messageId: string }>(`/api/chats/${chatId}/messages`, { method: "POST", body })
  ).messageId;
}

test("a real bot reads uploaded bytes from prompts, context and MCP, including queued sessions", async () => {
  await startBots();
  const chatId = await openChat("attachmentReader");
  const first = await sendFile(chatId, "first bytes", "queue");
  const reply = await nextBotMessage(chatId, first);
  const file = { filename: "č$(touch nope);'&.txt", bytes: "first bytes" };
  expect(JSON.parse(reply.content)).toEqual({
    pending: [file],
    context: [file],
    history: [file],
  });
  const queued = await sendFile(chatId, "queued bytes");
  await expect.poll(async () => (await chat(chatId)).queuedMessageIds).toContain(queued);
  const next = JSON.parse((await nextBotMessage(chatId, reply.messageId)).content);
  expect(next.pending[0].bytes).toBe("queued bytes");
  expect(next.history.map((f: { bytes: string }) => f.bytes)).toEqual([
    "first bytes",
    "queued bytes",
  ]);
  await expect.poll(async () => (await chat(chatId)).status).toBe("idle");
  const original = (await messages(chatId))[0].attachments![0];
  const orphan = uuidv7();
  await writeFile(join(uploadsDir, orphan), "orphan");
  await stopCli(server!);
  server = undefined;
  await startBots();
  expect((await messages(chatId))[0].attachments![0]).toEqual(original);
  const download = await fetch(url(`/api/chats/${chatId}/attachments/${original.attachmentId}`));
  expect(await download.text()).toBe("first bytes");
  expect(await readdir(uploadsDir)).not.toContain(orphan);
});

test.each(["wait", "cli-wait"])(
  "%s delivers a readable attachment to the running process",
  async (mode) => {
    await startBots();
    const chatId = await openChat("attachmentReader");
    const first = await send(chatId, mode);
    const reply = await nextBotMessage(chatId, first);
    await expect.poll(async () => (await chat(chatId)).waitingForMessage).toBe(true);
    await sendFile(chatId, "waited bytes");
    expect(
      JSON.parse((await nextBotMessage(chatId, reply.messageId)).content).waited[0].bytes,
    ).toBe("waited bytes");
  },
);

async function command<T>(type: string, payload: Record<string, unknown>): Promise<T> {
  const outcome = await api<{ status: string; reason?: string; result: T }>(
    "/api/commands?await=1",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, payload }),
    },
  );
  expect(outcome.status, outcome.reason).toBe("done");
  return outcome.result;
}

function queryPath(type: string, input: Record<string, unknown> = {}): string {
  return `/api/queries/${type}?${new URLSearchParams({ input: JSON.stringify(input) })}`;
}

test("a channel message reaches every bot in it, and each answers in its own chat", async () => {
  await startBots();
  const { channelId } = await command<{ channelId: string }>("stelis.CreateChannel", {
    name: "release",
    bots: ["echo", "directRunner"],
  });
  expect(await api<{ channels: unknown[] }>(queryPath("stelis.ListChannels"))).toEqual({
    channels: [
      expect.objectContaining({ channelId, name: "release", bots: ["echo", "directRunner"] }),
    ],
  });

  const content = JSON.stringify({ branch: "main" });
  const { messageId, chatIds } = await command<{ messageId: string; chatIds: string[] }>(
    "stelis.SendChannelMessage",
    { channelId, content },
  );
  expect(chatIds).toHaveLength(2);
  const [echoChat, runnerChat] = chatIds;
  expect((await nextBotMessage(echoChat!, messageId)).content).toBe(`1: ${content}`);
  const toolReply = await nextBotMessage(runnerChat!, messageId);
  expect(JSON.parse(toolReply.content.slice("tool: ".length))).toMatchObject({
    status: "done",
    result: { branch: "main", saved: true },
  });

  const { messages: transcript } = await api<{
    messages: { from: string; bot?: string; content: string }[];
  }>(queryPath("stelis.ReadChannel", { channelId }));
  expect(transcript[0]).toMatchObject({ from: "user", content });
  expect(
    transcript
      .slice(1)
      .map((message) => message.bot)
      .sort(),
  ).toEqual(["directRunner", "echo"]);

  const refused = await fetch(url(`/api/chats/${echoChat}/messages`), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "direct" }),
  });
  expect(refused.status).toBe(409);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
    "chat_in_channel",
  );

  await command("stelis.DeleteChannel", { channelId });
  expect(await api<{ channels: unknown[] }>(queryPath("stelis.ListChannels"))).toEqual({
    channels: [],
  });
  const missing = await fetch(url(queryPath("stelis.ReadChannel", { channelId })));
  expect(missing.status).toBe(422);
  expect(((await missing.json()) as { error: { message: string } }).error.message).toBe(
    `Unknown channel "${channelId}".`,
  );
}, 45_000);
