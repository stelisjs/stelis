import { describe, expect, test, vi } from "vite-plus/test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry } from "../../../core/eventsourcing/definitions/event.js";
import { ChatBoard } from "../../../core/bots/services/chat-board.js";
import {
  ChatService,
  type ChatSessions,
} from "../../../core/bots/services/chat-service.js";
import type { ChatHistoryPage } from "../../../core/bots/projections/chat-history.js";
import {
  ChatOpened,
  ChatMessageReceived,
  ChatMessageSent,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import {
  createStelisServer,
  type StelisServerDeps,
} from "../../http/express/app.js";
import type { StelisMcpConfig } from "../../../core/config/services/mcp-tools.js";
import { mcpMount } from "../../../platforms/node/start.js";
import { NotAChatSession } from "../../../core/bots/errors/bot-errors.js";
import type { RunService } from "../../../core/runs/services/run-service.js";
import { STELIS_MCP_PROTOCOL_VERSION } from "../tools.js";

function serveMcp(deps: StelisServerDeps & { mcp?: StelisMcpConfig }) {
  return createStelisServer(deps, [
    mcpMount({ ...deps, router: deps.reactions }),
  ]);
}

describe("the MCP HTTP endpoint", () => {
  test("binds chat calls to current request headers, including reopened sessions", async () => {
    const say = vi.fn(async () => {});
    const wait = vi.fn(async () => ({ status: "timeout" }));
    const history = vi.fn(() => ({ messages: [] }));
    const runTool = vi.fn(async () => ({
      commandId: "command",
      status: "done",
    }));
    const server = serveMcp({
      log: {} as EventLog,
      runService: {} as RunService,
      chats: {
        say,
        wait,
        history,
        runTool,
        toolsForChat: () => [],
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
      const first = await connect({
        "X-Stelis-Chat-Id": "chat",
        "X-Stelis-Run-Id": "run-1",
      });
      const reopened = await connect({
        "X-Stelis-Chat-Id": "chat",
        "X-Stelis-Run-Id": "run-2",
      });
      const other = await connect({
        "X-Stelis-Chat-Id": "other",
        "X-Stelis-Run-Id": "run-3",
      });
      const listed = (await reopened.listTools()).tools;
      expect(listed.map((tool) => tool.name)).not.toContain("stelis_wait");
      expect(listed.map((tool) => tool.name)).not.toContain("stelis_ask");
      await expect(
        reopened.callTool({
          name: "stelis_ask",
          arguments: { runId: "run-2", questions: { base: "Which base?" } },
        }),
      ).rejects.toThrow(/not found/i);
      await expect(
        reopened.callTool({
          name: "stelis_wait",
          arguments: { runId: "run-2" },
        }),
      ).rejects.toThrow(/not found/i);
      for (const name of [
        "stelis_say",
        "stelis_run_tool",
        "stelis_chat_history",
      ]) {
        const required =
          listed.find((tool) => tool.name === name)!.inputSchema.required ?? [];
        expect(required).not.toContain("chatId");
        expect(required).not.toContain("runId");
      }
      expect(
        listed.find((tool) => tool.name === "stelis_get_run")!.inputSchema
          .required,
      ).toContain("runId");
      for (const [client, chatId, runId] of [
        [first, "chat", "run-1"],
        [reopened, "chat", "run-2"],
        [other, "other", "run-3"],
      ] as const) {
        say.mockClear();
        const reply = await client.callTool({
          name: "stelis_say",
          arguments: { content: "Hello" },
        });
        expect(say).toHaveBeenCalledTimes(1);
        expect(reply.isError).not.toBe(true);
        expect(reply.structuredContent).toEqual({ status: "accepted" });
        expect(say).toHaveBeenLastCalledWith(chatId, runId, "Hello");
      }
      const pending = await reopened.callTool({
        name: "stelis_say",
        arguments: { content: "progress", wait: true },
      });
      expect(pending.structuredContent).toEqual({ status: "pending" });
      say.mockRejectedValueOnce(new NotAChatSession("chat", "run-2"));
      const rejected = await reopened.callTool({
        name: "stelis_say",
        arguments: { content: "refused" },
      });
      expect(rejected.isError).toBe(true);
      expect(rejected.content).toEqual([
        expect.objectContaining({
          text: expect.stringContaining("not_a_session"),
        }),
      ]);
      const idsFromResumedHistory = { chatId: "old-chat", runId: "old-run" };
      expect(
        (
          await reopened.callTool({
            name: "stelis_say",
            arguments: { ...idsFromResumedHistory, wait: true },
          })
        ).isError,
      ).not.toBe(true);
      expect(wait).toHaveBeenLastCalledWith(
        "chat",
        expect.objectContaining({ runId: "run-2" }),
      );
      expect(
        (
          await reopened.callTool({
            name: "stelis_chat_history",
            arguments: { chatId: "old-chat" },
          })
        ).isError,
      ).not.toBe(true);
      expect(history).toHaveBeenLastCalledWith("chat", expect.any(Object));
      expect(
        (
          await reopened.callTool({
            name: "stelis_chat_history",
            arguments: {},
          })
        ).isError,
      ).not.toBe(true);
      expect(history).toHaveBeenLastCalledWith("chat", {
        limit: 10,
        order: "desc",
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
        "chat",
        "run-2",
        "Save",
        {},
        expect.any(AbortSignal),
      );

      const unbound = await connect({});
      expect(
        (
          await unbound.callTool({
            name: "stelis_say",
            arguments: { content: "Hello" },
          })
        ).isError,
      ).toBe(true);
      expect(
        (
          await unbound.callTool({
            name: "stelis_say",
            arguments: {
              chatId: "manual-chat",
              runId: "manual-run",
              content: "Hello",
            },
          })
        ).isError,
      ).not.toBe(true);
      expect(say).toHaveBeenLastCalledWith(
        "manual-chat",
        "manual-run",
        "Hello",
      );
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      await server.close();
    }
  });

  test("reads bounded chat and thread pages through MCP and validates cursors and limits", async () => {
    const events = buildEventRegistry(stelisEvents);
    const log = new EventLog({ store: new MemoryStore(), registry: events });
    const metadata = { origin: "test" };
    for (const chatId of ["chat", "other"]) {
      await log.append(ChatOpened.create({ chatId, bot: "helper" }), metadata);
      for (let index = 1; index <= 12; index++) {
        const event = index % 2 ? ChatMessageReceived : ChatMessageSent;
        await log.append(
          event.create({
            chatId,
            bot: "helper",
            messageId: `${chatId}-${index}`,
            content: `Message ${index}`,
          }),
          metadata,
        );
      }
    }
    for (const [messageId, event] of [
      ["reply-1", ChatMessageReceived],
      ["reply-2", ChatMessageSent],
    ] as const) {
      await log.append(
        event.create({
          chatId: "chat",
          bot: "helper",
          messageId,
          threadId: "chat-11",
          content: "In the thread",
        }),
        metadata,
      );
    }
    const board = new ChatBoard({ log });
    await board.start();
    const chats = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots: [],
      sessions: {} as ChatSessions,
      runBoard: {
        get: () => undefined,
        all: () => [],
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
        ),
      );
      const read = (args: Record<string, unknown>) =>
        client.callTool({
          name: "stelis_chat_history",
          arguments: { chatId: "chat", ...args },
        });
      const first = await read({});
      expect(first.isError).not.toBe(true);
      const page = first.structuredContent as unknown as ChatHistoryPage;
      expect(page.messages).toHaveLength(10);
      expect(page.messages[0]).toMatchObject({
        messageId: "chat-12",
        from: "bot",
      });
      expect(page.messages[1]).toMatchObject({
        messageId: "chat-11",
        from: "user",
      });
      expect(page.nextCursor).toBe("chat-3");
      const second = await read({
        before: page.nextCursor,
        limit: 10,
        order: "desc",
      });
      expect(second.structuredContent).toMatchObject({
        messages: [{ messageId: "chat-2" }, { messageId: "chat-1" }],
      });
      expect(second.structuredContent).not.toHaveProperty("nextCursor");
      const forward = await read({
        after: "chat-3",
        before: "chat-7",
        order: "asc",
        limit: 2,
      });
      expect(forward.structuredContent).toMatchObject({
        messages: [{ messageId: "chat-4" }, { messageId: "chat-5" }],
        nextCursor: "chat-5",
      });
      const foreignCursor = await read({ before: "other-5" });
      expect(foreignCursor.isError).toBe(true);
      expect(foreignCursor.content).toEqual([
        {
          type: "text",
          text: expect.stringContaining('"code": "unknown_chat_message"'),
        },
      ]);
      const thread = await read({ thread: "chat-11", order: "asc" });
      expect(thread.structuredContent).toEqual({
        messages: [
          expect.objectContaining({ messageId: "chat-11" }),
          expect.objectContaining({
            messageId: "reply-1",
            threadId: "chat-11",
            from: "user",
          }),
          expect.objectContaining({
            messageId: "reply-2",
            threadId: "chat-11",
            from: "bot",
          }),
        ],
      });
      const foreignThread = await read({ thread: "other-11" });
      expect(foreignThread.isError).toBe(true);
      expect(foreignThread.content).toEqual([
        {
          type: "text",
          text: expect.stringContaining('"code": "unknown_chat_message"'),
        },
      ]);
      expect((await read({ chatId: "missing" })).isError).toBe(true);
      for (const limit of [0, 101, 1.5]) {
        expect((await read({ limit })).isError).toBe(true);
      }
      expect((await read({ order: "invalid" })).isError).toBe(true);
      expect((await read({ before: "" })).isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
      board.stop();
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
