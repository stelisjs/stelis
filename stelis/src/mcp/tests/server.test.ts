import { describe, expect, test } from "vitest";
import type { EventLog } from "../../event-store/event-log.js";
import { createStelisServer } from "../../server/server.js";
import type { TaskService } from "../../tasks/task-service.js";

describe("the MCP HTTP endpoint", () => {
  test("rejects request bodies larger than the server limit", async () => {
    const server = createStelisServer({
      log: {} as EventLog,
      events: new Map(),
      taskService: {} as TaskService,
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
    const server = createStelisServer({
      log: {} as EventLog,
      events: new Map(),
      taskService: {} as TaskService,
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
