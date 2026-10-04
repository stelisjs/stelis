import { expect, test, vi } from "vitest";
import type { ChatService } from "../../bots/chat-service.js";
import type { EventLog } from "../../event-store/event-log.js";
import type { TaskService } from "../../tasks/task-service.js";
import { createStelisServer } from "../server.js";

test("say answers 202 once the reply command is saved", async () => {
  const say = vi.fn<ChatService["say"]>(async () => {});
  const done = vi.fn();
  const server = createStelisServer({
    log: {} as EventLog,
    events: new Map(),
    taskService: {} as TaskService,
    chats: { say, done } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/chats/chat/say`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: "run", content: "Hello" }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({});
    expect(say).toHaveBeenCalledWith("chat", "run", "Hello");
    expect(done).not.toHaveBeenCalled();
  } finally {
    await server.close();
  }
});

test("the done endpoint defers termination until after acknowledging completion", async () => {
  let doneReturned = false;
  let returnedBeforeTermination = false;
  const terminated = Promise.withResolvers<void>();
  const terminate = vi.fn(() => {
    returnedBeforeTermination = doneReturned;
    terminated.resolve();
  });
  const done = vi.fn<ChatService["done"]>(async (_chat, _task, deferDone) => {
    deferDone!(terminate);
    doneReturned = true;
    return { done: true };
  });
  const server = createStelisServer({
    log: {} as EventLog,
    events: new Map(),
    taskService: {} as TaskService,
    chats: { done } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/chats/chat/done`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: "run" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ done: true });
    expect(done).toHaveBeenCalledWith("chat", "run", expect.any(Function));
    await terminated.promise;
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(returnedBeforeTermination).toBe(true);
  } finally {
    await server.close();
  }
});
