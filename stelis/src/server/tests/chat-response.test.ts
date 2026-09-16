import { expect, test, vi } from "vitest";
import type { ChatService } from "../../bots/chat-service.js";
import type { EventLog } from "../../event-store/event-log.js";
import type { TaskService } from "../../tasks/task-service.js";
import { createStelisServer } from "../server.js";

test("the CLI say endpoint defers termination until after returning the reply", async () => {
  let sayReturned = false;
  let returnedBeforeTermination = false;
  const terminated = Promise.withResolvers<void>();
  const terminate = vi.fn(() => {
    returnedBeforeTermination = sayReturned;
    terminated.resolve();
  });
  const say = vi.fn<ChatService["say"]>(async (_chat, _task, _content, options) => {
    options!.deferDone!(terminate);
    sayReturned = true;
    return { messageId: "reply", done: true };
  });
  const server = createStelisServer({
    log: {} as EventLog,
    events: new Map(),
    taskService: {} as TaskService,
    chats: { say } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/chats/chat/say`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: "run", content: "Goodbye", done: true }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ messageId: "reply", done: true });
    expect(say).toHaveBeenCalledWith("chat", "run", "Goodbye", {
      done: true,
      deferDone: expect.any(Function),
    });
    await terminated.promise;
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(returnedBeforeTermination).toBe(true);
  } finally {
    await server.close();
  }
});
