import { expect, test, vi } from "vite-plus/test";
import type { ChatService } from "../../../../core/bots/services/chat-service.js";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { createStelisServer } from "../app.js";

test("say answers 202 once the reply command is saved", async () => {
  const say = vi.fn<ChatService["say"]>(async () => {});
  const done = vi.fn();
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { say, done } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/chats/chat/say`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: "run", content: "Hello" }),
      },
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({});
    expect(say).toHaveBeenCalledWith("chat", "run", "Hello");
    expect(done).not.toHaveBeenCalled();
  } finally {
    await server.close();
  }
});

test("activity passes the session's status along, and an empty text takes it down", async () => {
  const activity = vi.fn<ChatService["activity"]>(() => ({ shown: true }));
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { activity } as unknown as ChatService,
  });
  const port = await server.listen(0);
  const post = (body: unknown) =>
    fetch(`http://127.0.0.1:${port}/api/chats/chat/activity`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const response = await post({ runId: "run", text: "Bash: npm test" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ shown: true });
    expect(activity).toHaveBeenLastCalledWith("chat", "run", "Bash: npm test");
    await post({ runId: "run" });
    expect(activity).toHaveBeenLastCalledWith("chat", "run", undefined);
    await post({ runId: "run", text: "" });
    expect(activity).toHaveBeenLastCalledWith("chat", "run", undefined);
    expect((await post({ text: "Bash: ls" })).status).toBe(400);
    expect(activity).toHaveBeenCalledTimes(3);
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
  const done = vi.fn<ChatService["done"]>(async (_chat, _run, deferDone) => {
    deferDone!(terminate);
    doneReturned = true;
    return { done: true };
  });
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { done } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/chats/chat/done`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: "run" }),
      },
    );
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
