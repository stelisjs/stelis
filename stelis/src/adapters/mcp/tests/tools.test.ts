import { describe, expect, test, vi } from "vite-plus/test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry } from "../../../core/eventsourcing/definitions/event.js";
import { ChannelBoard } from "../../../core/bots/services/channel-board.js";
import { ChatService } from "../../../core/bots/services/chat-service.js";
import { defineBotTemplate } from "../../../core/bots/definitions/bot-template.js";
import { BotRegistry } from "../../../core/bots/services/bot-registry.js";
import { BOT_SESSION_RUN_TYPE } from "../../../core/system/definitions/stelis-runs.js";
import type { RunState } from "../../../core/runs/projections/run-fold.js";
import {
  BotCreated,
  ChannelOpened,
  ChannelMessageReceived,
  ChannelMessageSent,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import {
  createStelisServer,
  type StelisServerDeps,
} from "../../http/express/app.js";
import type { StelisMcpConfig } from "../../../core/config/services/mcp-tools.js";
import { mcpMount } from "../../../platforms/node/start.js";
import {
  ChannelNotPublic,
  NotABotSession,
  NotSubscribed,
} from "../../../core/bots/errors/bot-errors.js";
import type { RunService } from "../../../core/runs/services/run-service.js";
import { STELIS_MCP_PROTOCOL_VERSION } from "../tools.js";

function serveMcp(deps: StelisServerDeps & { mcp?: StelisMcpConfig }) {
  return createStelisServer(deps, [
    mcpMount({ ...deps, router: deps.reactions }),
  ]);
}

describe("the MCP HTTP endpoint", () => {
  test("binds bot session calls to the connection's run id", async () => {
    const sendMessage = vi.fn(async () => {});
    const getMessage = vi.fn(() => message);
    const getMessages = vi.fn(() => [message]);
    const runTool = vi.fn(async () => ({
      commandId: "command",
      status: "done",
    }));
    const runTriggerTool = vi.fn(async () => ({
      commandId: "trigger",
      status: "done",
    }));
    const sessionOf = vi.fn((runId: string) => {
      if (!runId.startsWith("run-")) {
        throw new NotABotSession(runId);
      }
      return {
        bot: runId === "run-made" ? "made" : "helper",
        channelId: "chat",
      };
    });
    const message = {
      messageId: "m1",
      channelId: "chat",
      authorId: "user",
      mentions: [],
      content: "Hi",
      at: "2026-01-01T00:00:00.000Z",
    };
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
      chats: {
        sendMessage,
        getMessage,
        getMessages,
        runTool,
        runTriggerTool,
        sessionOf,
        toolsForRun: () => [],
      } as unknown as ChatService,
    });
    const port = await server.listen(0);
    const clients: Client[] = [];
    const connect = async (headers: Record<string, string>) => {
      const client = new Client(
        { name: "session-test", version: "1" },
        { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
      );
      clients.push(client);
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${port}/mcp`),
          {
            requestInit: { headers },
          },
        ),
      );
      return client;
    };
    try {
      const first = await connect({ "X-Stelis-Run-Id": "run-1" });
      const reopened = await connect({ "X-Stelis-Run-Id": "run-2" });
      const listed = (await reopened.listTools()).tools;
      for (const name of [
        "sendMessage",
        "getMessage",
        "getMessages",
        "stelis_run_tool",
      ]) {
        const required =
          listed.find((tool) => tool.name === name)!.inputSchema.required ?? [];
        expect(required).not.toContain("runId");
      }
      expect(
        listed.find((tool) => tool.name === "stelis_get_run")!.inputSchema
          .required,
      ).toContain("runId");
      const step = await connect({ "X-Stelis-Run-Id": "step-1" });
      const stepTools = (await step.listTools()).tools.map(({ name }) => name);
      for (const name of [
        "writeProfile",
        "listTriggers",
        "setTrigger",
        "removeTrigger",
      ]) {
        expect(listed.map((tool) => tool.name)).toContain(name);
        expect(stepTools).not.toContain(name);
      }
      const made = await connect({ "X-Stelis-Run-Id": "run-made" });
      const madeTools = (await made.listTools()).tools;
      const required = (name: string) =>
        madeTools.find((tool) => tool.name === name)?.inputSchema.required;
      expect(required("writeProfile")).toEqual(["profile"]);
      expect(required("setTrigger")).toEqual(["name", "on", "message"]);
      expect(required("removeTrigger")).toEqual(["name"]);
      expect(madeTools.map((tool) => tool.name)).toContain("listTriggers");
      expect(
        await made.callTool({
          name: "removeTrigger",
          arguments: { name: "companies" },
        }),
      ).toMatchObject({ structuredContent: { status: "done" } });
      expect(runTriggerTool).toHaveBeenCalledWith(
        "run-made",
        "removeTrigger",
        { name: "companies" },
        expect.any(AbortSignal),
      );
      for (const name of ["finishStage", "answerStage"]) {
        expect(
          listed.find((tool) => tool.name === name)!.inputSchema.properties,
        ).not.toHaveProperty("runId");
      }
      for (const [client, runId] of [
        [first, "run-1"],
        [reopened, "run-2"],
      ] as const) {
        sendMessage.mockClear();
        const sent = await client.callTool({
          name: "sendMessage",
          arguments: { channelId: "chat", message: "Hello" },
        });
        expect(sendMessage).toHaveBeenCalledTimes(1);
        expect(sent.isError).not.toBe(true);
        expect(sent.structuredContent).toEqual({ status: "accepted" });
        expect(sendMessage).toHaveBeenLastCalledWith(
          runId,
          "chat",
          "Hello",
          undefined,
        );
      }
      sendMessage.mockRejectedValueOnce(new NotSubscribed("helper", "other"));
      const rejected = await reopened.callTool({
        name: "sendMessage",
        arguments: { channelId: "other", message: "refused" },
      });
      expect(rejected.isError).toBe(true);
      expect(rejected.content).toEqual([
        expect.objectContaining({
          text: expect.stringContaining("not_subscribed"),
        }),
      ]);
      const fromResumedHistory = await reopened.callTool({
        name: "sendMessage",
        arguments: { runId: "old-run", channelId: "chat", message: "Hello" },
      });
      expect(fromResumedHistory.isError).not.toBe(true);
      expect(sendMessage).toHaveBeenLastCalledWith(
        "run-2",
        "chat",
        "Hello",
        undefined,
      );
      const finished = await reopened.callTool({
        name: "sendMessage",
        arguments: { channelId: "chat", message: "Added 3 ads.", done: true },
      });
      expect(finished.isError).not.toBe(true);
      expect(sendMessage).toHaveBeenLastCalledWith(
        "run-2",
        "chat",
        "Added 3 ads.",
        true,
      );
      const read = await reopened.callTool({
        name: "getMessage",
        arguments: { messageId: "m1" },
      });
      expect(read.structuredContent).toEqual({ message });
      expect(getMessage).toHaveBeenLastCalledWith("run-2", "m1");
      const page = await reopened.callTool({
        name: "getMessages",
        arguments: { channelId: "chat" },
      });
      expect(page.structuredContent).toEqual({ messages: [message] });
      expect(getMessages).toHaveBeenLastCalledWith("run-2", "chat", {
        size: 10,
      });
      expect(
        (
          await reopened.callTool({
            name: "stelis_run_tool",
            arguments: { tool: "Save", input: {} },
          })
        ).isError,
      ).not.toBe(true);
      expect(runTool).toHaveBeenLastCalledWith(
        "run-2",
        "Save",
        {},
        expect.any(AbortSignal),
      );

      const unbound = await connect({});
      expect(
        (
          await unbound.callTool({
            name: "sendMessage",
            arguments: { channelId: "chat", message: "Hello" },
          })
        ).isError,
      ).toBe(true);
      expect(
        (
          await unbound.callTool({
            name: "sendMessage",
            arguments: {
              runId: "run-manual",
              channelId: "chat",
              message: "Hello",
            },
          })
        ).isError,
      ).not.toBe(true);
      expect(sendMessage).toHaveBeenLastCalledWith(
        "run-manual",
        "chat",
        "Hello",
        undefined,
      );
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await server.close();
    }
  });

  test("a bot session opens a thread, sets its status and its bots", async () => {
    const runThreadTool = vi.fn(
      async (_runId: string, name: string, _input: unknown) => ({
        commandId: `c-${name}`,
        status: "done",
        result: { channelId: "thread-1" },
      }),
    );
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
      chats: {
        runThreadTool,
        sessionOf: () => ({ bot: "lead", channelId: "chat" }),
        toolsForRun: () => [],
      } as unknown as ChatService,
    });
    const port = await server.listen(0);
    const client = new Client(
      { name: "session-test", version: "1" },
      { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${port}/mcp`),
          { requestInit: { headers: { "X-Stelis-Run-Id": "run-1" } } },
        ),
      );
      const thread = {
        name: "Check main.tex",
        message: "Check main.tex against refs.bib.",
        bots: [{ bot: "reviewer", notify: "all" }],
      };
      const status = { channelId: "thread-1", status: "resolved" };
      const subscription = {
        channelId: "thread-1",
        bot: "editor",
        notify: "mentions",
      };

      expect(
        (await client.callTool({ name: "openThread", arguments: thread }))
          .structuredContent,
      ).toMatchObject({ status: "done", result: { channelId: "thread-1" } });
      await client.callTool({ name: "setThreadStatus", arguments: status });
      await client.callTool({
        name: "setSubscription",
        arguments: subscription,
      });

      expect(
        runThreadTool.mock.calls.map(([runId, name, input]) => [
          runId,
          name,
          input,
        ]),
      ).toEqual([
        ["run-1", "openThread", thread],
        ["run-1", "setThreadStatus", status],
        ["run-1", "setSubscription", subscription],
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  test("lists, joins and leaves channels as the connection's bot session", async () => {
    const listed = {
      channelId: "article",
      name: "Article",
      public: true,
      joined: false,
      bots: [],
      topic: "An article on the News page.",
    };
    const listChannels = vi.fn(() => [listed]);
    const joinChannel = vi.fn(
      async (_runId: string, channelId: string, notify: string) => ({
        channelId,
        notify,
      }),
    );
    const leaveChannel = vi.fn(async (_runId: string, channelId: string) => ({
      channelId,
    }));
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
      chats: {
        listChannels,
        joinChannel,
        leaveChannel,
        sessionOf: () => ({ bot: "helper", channelId: "chat" }),
        toolsForRun: () => [],
      } as unknown as ChatService,
    });
    const port = await server.listen(0);
    const client = new Client(
      { name: "session-test", version: "1" },
      { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${port}/mcp`),
          { requestInit: { headers: { "X-Stelis-Run-Id": "run-1" } } },
        ),
      );
      const call = (name: string, args: Record<string, unknown> = {}) =>
        client.callTool({ name, arguments: args });

      expect((await call("listChannels")).structuredContent).toEqual({
        channels: [listed],
      });
      expect(listChannels).toHaveBeenLastCalledWith("run-1");
      expect(
        (await call("joinChannel", { channelId: "article" })).structuredContent,
      ).toEqual({ channelId: "article", notify: "mentions" });
      await call("joinChannel", { channelId: "article", notify: "all" });
      expect(joinChannel).toHaveBeenLastCalledWith("run-1", "article", "all");
      expect(
        (await call("leaveChannel", { channelId: "article" }))
          .structuredContent,
      ).toEqual({ channelId: "article" });
      expect(leaveChannel).toHaveBeenLastCalledWith("run-1", "article");

      joinChannel.mockRejectedValueOnce(new ChannelNotPublic("planning"));
      const refused = await call("joinChannel", { channelId: "planning" });
      expect(refused.isError).toBe(true);
      expect(refused.content).toEqual([
        expect.objectContaining({
          text: expect.stringContaining("private_channel"),
        }),
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  test("reads bounded channel pages through MCP and validates cursors and sizes", async () => {
    const events = buildEventRegistry(stelisEvents);
    const log = new EventLog({ store: new MemoryStore(), registry: events });
    const metadata = { origin: "test" };
    for (const [channelId, bot] of [
      ["chat", "helper"],
      ["other", "stranger"],
    ]) {
      await log.append(
        ChannelOpened.create({
          channelId,
          name: channelId,
          bots: [{ bot, notify: "all" }],
        }),
        metadata,
      );
      for (let index = 1; index <= 12; index++) {
        const messageId = `${channelId}-${index}`;
        const content = `Message ${index}`;
        await log.append(
          index % 2
            ? ChannelMessageReceived.create({
                channelId,
                messageId,
                content,
                mentions: [],
              })
            : ChannelMessageSent.create({
                channelId,
                authorId: bot,
                messageId,
                content,
                mentions: [],
              }),
          metadata,
        );
      }
    }
    await log.append(
      ChannelMessageReceived.create({
        channelId: "chat",
        messageId: "reply",
        replyTo: "chat-11",
        content: "About that",
        mentions: [],
      }),
      metadata,
    );
    await log.append(
      BotCreated.create({
        id: "helper",
        name: "Helper",
        template: "helper",
        config: {},
      }),
      metadata,
    );
    const bots = new BotRegistry({
      log,
      templates: [
        defineBotTemplate({
          name: "helper",
          configurable: {},
          newSession: "true",
        }),
      ],
    });
    await bots.start();
    const board = new ChannelBoard({ log });
    await board.start();
    const session = {
      runId: "run-1",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { bot: "helper", channelId: "chat" },
    } as unknown as RunState;
    const chats = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots,
      runBoard: {
        get: (runId) => (runId === "run-1" ? session : undefined),
        all: () => [session],
        onChange: () => () => {},
      },
    });
    const server = serveMcp({ log, chats, runService: {} as RunService });
    const port = await server.listen(0);
    const client = new Client(
      { name: "history-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${port}/mcp`),
          { requestInit: { headers: { "X-Stelis-Run-Id": "run-1" } } },
        ),
      );
      const read = (args: Record<string, unknown>) =>
        client.callTool({
          name: "getMessages",
          arguments: { channelId: "chat", ...args },
        });
      const ids = (page: Awaited<ReturnType<typeof read>>) =>
        (
          page.structuredContent as { messages: { messageId: string }[] }
        ).messages.map((message) => message.messageId);
      const first = await read({});
      expect(first.isError).not.toBe(true);
      expect(ids(first)).toEqual([
        ...Array.from({ length: 9 }, (_, index) => `chat-${index + 4}`),
        "reply",
      ]);
      expect(first.structuredContent).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({ messageId: "chat-11", authorId: "user" }),
          expect.objectContaining({ messageId: "chat-12", authorId: "helper" }),
          expect.objectContaining({ messageId: "reply", replyTo: "chat-11" }),
        ]),
      });
      expect(ids(await read({ before: "chat-3", size: 10 }))).toEqual([
        "chat-1",
        "chat-2",
      ]);
      expect(ids(await read({ before: "chat-7", size: 2 }))).toEqual([
        "chat-5",
        "chat-6",
      ]);
      const foreignCursor = await read({ before: "other-5" });
      expect(foreignCursor.isError).toBe(true);
      expect(foreignCursor.content).toEqual([
        {
          type: "text",
          text: expect.stringContaining('"code": "unknown_message"'),
        },
      ]);
      const unsubscribed = await read({ channelId: "other" });
      expect(unsubscribed.content).toEqual([
        {
          type: "text",
          text: expect.stringContaining('"code": "not_subscribed"'),
        },
      ]);
      expect((await read({ channelId: "missing" })).isError).toBe(true);
      for (const size of [0, 101, 1.5]) {
        expect((await read({ size })).isError).toBe(true);
      }
      expect((await read({ before: "" })).isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
      board.stop();
      bots.stop();
    }
  });

  test("rejects request bodies larger than the server limit", async () => {
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
    });
    const port = await server.listen(0);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(1024 * 1024 + 1),
      });

      expect(response.status).toBe(413);
    } finally {
      await server.close();
    }
  });

  test("keeps malformed JSON on the MCP parse-error path", async () => {
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
    });
    const port = await server.listen(0);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700 },
      });
    } finally {
      await server.close();
    }
  });
});
