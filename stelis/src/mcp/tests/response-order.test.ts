import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Request, Response } from "express";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, vi } from "vitest";
import { AttachmentStore } from "../../bots/attachment-store.js";
import { ChatBoard } from "../../bots/chat-board.js";
import { ChatService, type ChatSessions } from "../../bots/chat-service.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { ChatOpened, ChatMessageSent, stelisEvents } from "../../stelisEvents.js";
import type { TaskService } from "../../tasks/task-service.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { createStelisMcpEndpoint } from "../server.js";
import { STELIS_MCP_PROTOCOL_VERSION } from "../tools.js";

test.each([
  [undefined, false],
  ["Goodbye", false],
  ["Goodbye", true],
] as const)(
  "ends the session only after a complete MCP response: content=%s, disconnect=%s",
  async (content, disconnect) => {
    const store = new MemoryStore();
    const log = new EventLog({ store, registry: buildEventRegistry(stelisEvents) });
    await log.append(ChatOpened.create({ chatId: "chat", bot: "helper" }), { origin: "test" });
    const board = new ChatBoard({ log });
    await board.start();
    const order: string[] = [];
    const terminated = Promise.withResolvers<void>();
    const done = vi.fn(() => {
      order.push("terminate");
      terminated.resolve();
      return true;
    });
    const chats = new ChatService({
      attachments: new AttachmentStore(process.cwd()),
      log,
      board,
      bots: [],
      sessions: {
        session: (taskId: string) => ({ taskId, chatId: "chat", bot: "helper" }),
        status: () => ({ running: "run", queued: 0 }),
        done,
      } as unknown as ChatSessions,
      taskBoard: { get: () => undefined },
    });
    vi.spyOn(chats, "toolsForChat").mockReturnValue([]);
    const endpoint = createStelisMcpEndpoint({
      version: "test",
      chats,
      taskService: {} as TaskService,
    });
    const ready = Promise.withResolvers<() => void>();
    let response: ServerResponse | undefined;
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const request = JSON.parse(body.toString());
      if (request.method === "tools/call" && request.params.arguments.done === true) {
        response = res;
        res.on("finish", () => order.push("response-finished"));
        const end = res.end.bind(res);
        // Hold the last bytes back. A completed tool callback is not yet a sent response.
        res.end = ((...args: Parameters<typeof res.end>) => {
          ready.resolve(() => end(...args));
          return res;
        }) as typeof res.end;
      }
      (req as Request).body = body;
      await endpoint.handle(req as Request, res as Response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = new Client(
      { name: "response-order-test", version: "1" },
      {
        versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } },
      },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`),
          {
            requestInit: { headers: { "X-Stelis-Chat-Id": "chat", "X-Stelis-Task-Id": "run" } },
          },
        ),
      );
      const result = client.callTool({ name: "stelis_say", arguments: { content, done: true } });
      const flush = await ready.promise;
      expect(response?.writableFinished).toBe(false);
      expect(done).not.toHaveBeenCalled();
      expect(store.committed.filter((event) => event.type === ChatMessageSent.name)).toHaveLength(
        content === undefined ? 0 : 1,
      );
      // An unrelated response must not release this request's termination action.
      await client.callTool({ name: "stelis_chat_history", arguments: {} });
      expect(done).not.toHaveBeenCalled();
      if (disconnect) {
        response!.destroy();
        await expect(result).rejects.toThrow();
        expect(done).not.toHaveBeenCalled();
        expect(order).toEqual([]);
        return;
      }
      flush();
      expect((await result).structuredContent).toMatchObject({ status: "done" });
      expect(response?.writableFinished).toBe(true);
      await terminated.promise;
      expect(order).toEqual(["response-finished", "terminate"]);
    } finally {
      await client.close();
      await endpoint.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      board.stop();
    }
  },
);
