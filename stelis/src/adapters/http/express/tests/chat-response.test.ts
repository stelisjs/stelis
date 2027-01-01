import { expect, test, vi } from "vite-plus/test";
import type { ChatService } from "../../../../core/bots/services/chat-service.js";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { createStelisServer } from "../app.js";

test("say answers 202 once the reply command is saved", async () => {
  const reply = vi.fn<ChatService["reply"]>(async () => {});
  const done = vi.fn();
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { reply, done } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/channels/channel/say`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: "run", content: "Hello" }),
      },
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({});
    expect(reply).toHaveBeenCalledWith("run", "Hello", undefined);
    expect(done).not.toHaveBeenCalled();
  } finally {
    await server.close();
  }
});

test("say with done sends the reply as the report of finished work", async () => {
  const reply = vi.fn<ChatService["reply"]>(async () => {});
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { reply } as unknown as ChatService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/channels/channel/say`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: "run", content: "Checked", done: true }),
      },
    );
    expect(response.status).toBe(202);
    expect(reply).toHaveBeenCalledWith("run", "Checked", true);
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
    fetch(`http://127.0.0.1:${port}/api/channels/channel/activity`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const response = await post({ runId: "run", text: "Bash: npm test" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ shown: true });
    expect(activity).toHaveBeenLastCalledWith("run", "Bash: npm test");
    await post({ runId: "run" });
    expect(activity).toHaveBeenLastCalledWith("run", undefined);
    await post({ runId: "run", text: "" });
    expect(activity).toHaveBeenLastCalledWith("run", undefined);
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
  const done = vi.fn<ChatService["done"]>(async (_run, deferDone) => {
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
      `http://127.0.0.1:${port}/api/channels/channel/done`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: "run" }),
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ done: true });
    expect(done).toHaveBeenCalledWith("run", expect.any(Function));
    await terminated.promise;
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(returnedBeforeTermination).toBe(true);
  } finally {
    await server.close();
  }
});

test("a thread tool called by a session goes to the thread tools, and any other to the bot's own", async () => {
  const outcome = { commandId: "c", status: "done", result: {} };
  const runTool = vi.fn(async () => outcome);
  const runThreadTool = vi.fn(async () => outcome);
  const server = createStelisServer({
    log: {} as EventLog,
    runService: {} as RunService,
    chats: { runTool, runThreadTool } as unknown as ChatService,
  });
  const port = await server.listen(0);
  const call = (tool: string) =>
    fetch(`http://127.0.0.1:${port}/api/channels/channel/tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId: "run", tool, input: { name: "Check" } }),
    });
  try {
    expect((await call("openThread")).status).toBe(200);
    expect((await call("Rebase")).status).toBe(200);
    expect(runThreadTool.mock.calls.map((each) => each.slice(0, 3))).toEqual([
      ["run", "openThread", { name: "Check" }],
    ]);
    expect(runTool.mock.calls.map((each) => each.slice(0, 3))).toEqual([
      ["run", "Rebase", { name: "Check" }],
    ]);
  } finally {
    await server.close();
  }
});
