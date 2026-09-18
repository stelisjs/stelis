// The service against a real log, board and router, with the session host
// replaced by a fake that records what it is handed: everything here is about
// what lands on the log and what comes back, not about PTYs.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Connector, ConnectorStartContext } from "../../connectors/connector.js";
import { connectorEvent, connectorEventName } from "../../connectors/connector.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  stelisEvents,
  TaskDispatched,
} from "../../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE } from "../../stelisTasks.js";
import {
  NotAChatSession,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownTool,
} from "../../tasks/errors.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { WorkflowRouter } from "../../tasks/workflow-router.js";
import { defineHandler, defineWorkflow, type StepExecutor } from "../../tasks/workflow.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";
import { defineBot, type ChatMessage } from "../bot.js";
import { ChatBoard } from "../chat-board.js";
import type { RunningSession } from "../bot-session-host.js";
import { ChatService, type ChatSessions } from "../chat-service.js";

const Rebase = command("Rebase", z.object({ branch: z.string() }));
const Direct = command(
  "Direct",
  z.object({
    action: z.enum(["read", "save", "reject", "partial"]),
    branch: z.string().trim().default("main"),
  }),
);
const directHandler = defineHandler({
  trigger: Direct,
  async handler({ payload }, { emit }) {
    if (payload.action === "reject") throw new Error("cannot save");
    if (payload.action !== "read") await emit(Rebased.create({ branch: payload.branch }));
    if (payload.action === "partial") throw new Error("failed after save");
    return { branch: payload.branch };
  },
});
const Rebased = event("Rebased", z.object({ branch: z.string() }));
const rebaseFlow = defineWorkflow({
  name: "rebaseFlow",
  trigger: Rebase,
  async handler(rebase, { emit }) {
    await emit(Rebased.create({ branch: rebase.payload.branch }));
    return { branch: rebase.payload.branch };
  },
});

// A Discord connector's shape without Discord: one DM subscription, and a
// `send` that records what it was asked to deliver.
class FakeDiscord implements Connector {
  readonly id = "team";
  readonly provider = "discord";
  readonly sent: { channelId: string; content: string }[] = [];
  failSend = false;
  async start(_context: ConnectorStartContext): Promise<void> {}
  async stop(): Promise<void> {}
  async send(message: { channelId: string; content: string }): Promise<string> {
    if (this.failSend) throw new Error("gateway down");
    this.sent.push(message);
    return `sent-${this.sent.length}`;
  }
}

const messageSchema = z.object({
  connectionId: z.string(),
  messageId: z.string(),
  channelId: z.string(),
  authorId: z.string(),
  author: z.object({ id: z.string(), username: z.string(), displayName: z.string().optional() }),
  content: z.string(),
});

class FakeSessions implements ChatSessions {
  readonly handed: ChatMessage[] = [];
  readonly queue: ChatMessage[] = [];
  running: RunningSession | undefined;
  stopped: string[] = [];
  finished: string[] = [];
  readonly listeners = new Set<() => void>();
  waiter: ((message: ChatMessage | undefined) => void) | undefined;

  received(message: ChatMessage): void {
    this.handed.push(message);
    if (this.waiter !== undefined) {
      const waiter = this.waiter;
      this.waiter = undefined;
      waiter(message);
    } else {
      this.queue.push(message);
    }
  }
  nextMessage(
    _chatId: string,
    _taskId: string,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ) {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise<ChatMessage | undefined>((resolve) => {
      this.waiter = resolve;
      if (options.timeoutMs !== undefined) setTimeout(() => resolve(undefined), options.timeoutMs);
    });
  }
  stopSession(chatId: string): boolean {
    this.stopped.push(chatId);
    return this.#end();
  }
  done(chatId: string): boolean {
    this.finished.push(chatId);
    return this.#end();
  }
  #end(): boolean {
    const had = this.running !== undefined;
    this.running = undefined;
    for (const listener of this.listeners) listener();
    return had;
  }
  status(chatId: string) {
    return {
      running: this.running?.chatId === chatId ? this.running.taskId : undefined,
      queued: this.queue.length,
      queuedMessageIds: this.queue.map((message) => message.messageId),
      waitingForMessage: this.running?.chatId === chatId && this.waiter !== undefined,
    };
  }
  session(taskId: string) {
    return this.running?.taskId === taskId ? this.running : undefined;
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  run(session: RunningSession): void {
    this.running = session;
    for (const listener of this.listeners) listener();
  }
}

const never = new AbortController().signal;

describe("ChatService", () => {
  let discord: FakeDiscord;
  let log: EventLog;
  let board: ChatBoard;
  let taskBoard: TaskBoard;
  let router: WorkflowRouter;
  let sessions: FakeSessions;
  let service: ChatService;
  let warn: ReturnType<typeof vi.fn>;
  let inbox: ReturnType<typeof connectorEvent>;

  async function logged(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read({ kinds: ["event", "command"] })) out.push(e);
    return out;
  }

  async function until(predicate: () => boolean, what: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (predicate()) return;
      await tick();
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }

  beforeEach(async () => {
    discord = new FakeDiscord();
    inbox = connectorEvent(connectorEventName("discord", "team", "inbox"), messageSchema, {
      connector: discord,
      connectionId: "team",
      provider: "discord",
      subscriptionId: "inbox",
      definition: { kind: "dm", id: "inbox" },
    });
    const helper = defineBot({
      id: "helper",
      name: "Display name",
      newSession: "true",
      mcpTools: [rebaseFlow, Direct, Rebase],
      connections: [inbox],
    });
    const registry = buildEventRegistry({ ...stelisEvents, Rebased, [inbox.name]: inbox });
    log = new EventLog({
      store: new MemoryStore(),
      registry,
      commands: buildCommandRegistry({ Rebase, Direct }),
    });
    warn = vi.fn();
    board = new ChatBoard({ log, warn });
    await board.start();
    taskBoard = new TaskBoard({ log });
    await taskBoard.start();
    const executor: StepExecutor = { run: () => Promise.reject(new Error("no steps here")) };
    router = new WorkflowRouter({
      log,
      workflows: [rebaseFlow],
      handlers: [directHandler],
      executor,
      warn,
    });
    await router.start();
    sessions = new FakeSessions();
    service = new ChatService({
      log,
      board,
      bots: [helper],
      sessions,
      taskBoard,
      workflows: router,
      connectors: [discord],
      warn,
      deliveryLimit: 12,
    });
    service.start();
  });

  afterEach(() => {
    service.stop();
    router.stop();
    taskBoard.stop();
    board.stop();
  });

  test("opens a chat for a bot with the chat id as correlation, and refuses an unknown bot", async () => {
    const { chatId } = await service.open("helper");
    const opened = (await logged()).find((e) => ChatOpened.is(e))!;
    expect(opened.payload).toEqual({ chatId, bot: "helper", channel: { kind: "api" } });
    expect(opened.correlationId).toBe(chatId);
    expect(opened.origin).toBe("bot:helper");
    expect(service.get(chatId)).toMatchObject({
      chatId,
      bot: "helper",
      status: "idle",
      queued: 0,
      messages: 0,
    });
    expect(service.list("helper")).toHaveLength(1);
    expect(service.list("other")).toEqual([]);
    await expect(service.open("other")).rejects.toThrow(UnknownBot);
    expect(() => service.get("nope")).toThrow(UnknownChat);
  });

  test("a received message is recorded and handed to the session host once folded", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "hi there");
    await until(() => sessions.handed.length === 1, "the host to be handed the message");
    expect(sessions.handed[0]).toMatchObject({
      messageId,
      chatId,
      from: "user",
      content: "hi there",
    });
    const received = (await logged()).find((e) => ChatMessageReceived.is(e))!;
    expect(received.correlationId).toBe(chatId);
    expect(service.messages(chatId)).toHaveLength(1);
  });

  test("say appends under the session's lineage, caused by the message it answers", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "question");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });

    const said = await service.say(chatId, "s1", "answer");
    const sent = (await logged()).find((e) => ChatMessageSent.is(e))!;
    expect(sent.payload).toEqual({ chatId, messageId: said.messageId, content: "answer" });
    expect(sent.taskId).toBe("s1");
    expect(sent.correlationId).toBe(chatId);
    expect(sent.causationId).toBe(board.eventIdOf(messageId));
    expect(service.messages(chatId, messageId, "bot").map((m) => m.content)).toEqual(["answer"]);
    await expect(service.say(chatId, "not-a-session", "x")).rejects.toThrow(NotAChatSession);
  });

  test("say with done appends the message, then ends the chat's running session", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "question");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });

    const said = await service.say(chatId, "s1", "bye", { done: true });
    expect(said).toMatchObject({ messageId: expect.any(String), done: true });
    expect(service.messages(chatId, messageId, "bot").map((m) => m.content)).toEqual(["bye"]);
    expect(sessions.finished).toEqual([chatId]);
    expect(service.get(chatId).status).toBe("idle");

    // Nothing runs any more, so done alone has nothing to end and says so.
    await expect(service.say(chatId, "not-a-session", undefined, { done: true })).rejects.toThrow(
      NotAChatSession,
    );
    sessions.run({ taskId: "s2", chatId, bot: "helper", lastMessageId: messageId });
    await expect(service.say(chatId, "s2", undefined, { done: true })).resolves.toEqual({
      done: true,
    });
    expect(
      await logged().then((events) => events.filter((e) => ChatMessageSent.is(e)).length),
    ).toBe(1);
  });

  test("defers done until the response finishes and never ends a replacement session", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const deferDone = vi.fn();
    const said = await service.say(chatId, "s1", "bye", { done: true, deferDone });
    expect(said).toMatchObject({ messageId: expect.any(String), done: true });
    expect(sessions.finished).toEqual([]);
    expect(service.messages(chatId).map((message) => message.content)).toEqual(["bye"]);
    expect(deferDone).toHaveBeenCalledTimes(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual([chatId]);

    sessions.run({ taskId: "s2", chatId, bot: "helper" });
    await service.say(chatId, "s2", undefined, { done: true, deferDone });
    sessions.run({ taskId: "s3", chatId, bot: "helper" });
    deferDone.mock.calls[1]![0]();
    expect(sessions.finished).toEqual([chatId]);
    expect(sessions.running?.taskId).toBe("s3");
  });

  test("a finished session of the chat may still say, known from the task board", async () => {
    const { chatId } = await service.open("helper");
    await log.append(
      TaskDispatched.create({
        taskId: "old",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: "helper", chatId, command: "true" },
      }),
      { origin: "bot:helper", taskId: "old" },
    );
    await until(() => taskBoard.get("old") !== undefined, "the dispatch to fold");
    await expect(service.say(chatId, "old", "late")).resolves.toMatchObject({
      messageId: expect.any(String),
    });
  });

  test("wait resolves on the next message from one side, on a status change, or pending", async () => {
    const { chatId } = await service.open("helper");
    const pending = service.wait(chatId, { from: "bot", timeoutMs: 20 });
    expect(await pending).toEqual({ pending: true });

    const waiting = service.wait(chatId, { from: "bot", timeoutMs: 5_000 });
    const { messageId: userMessage } = await service.receive(chatId, "ignored by a from=bot wait");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: userMessage });
    const { messageId } = await service.say(chatId, "s1", "reply");
    expect(await waiting).toMatchObject({ message: { messageId, content: "reply" } });

    expect(
      await service.wait(chatId, { after: messageId, from: "bot", status: "idle", timeoutMs: 20 }),
    ).toEqual({
      status: "running",
      running: "s1",
    });
    const statusChange = service.wait(chatId, {
      after: messageId,
      from: "bot",
      status: "running",
      timeoutMs: 5_000,
    });
    sessions.stopSession(chatId);
    expect(await statusChange).toEqual({ status: "idle", running: undefined });
  });

  test("a session's wait takes the next user message off the queue", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    const next = service.wait(chatId, { taskId: "s1", timeoutMs: 5_000 });
    expect(service.get(chatId)).toMatchObject({
      status: "running",
      running: "s1",
      waitingForMessage: true,
    });
    const { messageId } = await service.receive(chatId, "follow-up");
    expect(await next).toMatchObject({ message: { messageId, from: "user" } });
    expect(service.get(chatId)).toMatchObject({ status: "running", waitingForMessage: false });
    await expect(service.wait(chatId, { taskId: "other" })).rejects.toThrow(NotAChatSession);
  });

  test("stop kills the running session and says whether there was one", async () => {
    const { chatId } = await service.open("helper");
    expect(service.stopChat(chatId)).toEqual({ stopped: false });
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    expect(service.stopChat(chatId)).toEqual({ stopped: true });
    expect(sessions.stopped).toEqual([chatId, chatId]);
  });

  test("runTool sends the command under the session's lineage and returns the instance", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "rebase please");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });

    const started = await service.runTool(chatId, "s1", "rebaseFlow", { branch: "main" }, never);
    const sent = (await logged()).find((e) => e.kind === "command")!;
    expect(sent.id).toBe(started.commandId);
    expect(sent.type).toBe("Rebase");
    expect(sent.payload).toEqual({ branch: "main" });
    expect(sent.taskId).toBe("s1");
    expect(sent.correlationId).toBe(chatId);
    expect(sent.causationId).toBe(board.eventIdOf(messageId));
    if (!("workflowId" in started)) throw new Error("Expected a workflow tool");
    expect(await router.awaitInstance(started.workflowId, never)).toMatchObject({
      status: "succeeded",
      result: { branch: "main" },
    });
  });

  test.each(["read", "save"])(
    "direct command %s returns its result with no workflow instance",
    async (action) => {
      const { chatId } = await service.open("helper");
      const { messageId } = await service.receive(chatId, "save please");
      sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });
      const outcome = await service.runTool(
        chatId,
        "s1",
        "Direct",
        { action, branch: " main " },
        never,
      );
      expect(outcome).toMatchObject({ status: "done", result: { branch: "main" } });
      expect(outcome).not.toHaveProperty("workflowId");
      const sent = (await logged()).find((e) => e.id === outcome.commandId)!;
      expect(sent).toMatchObject({
        kind: "command",
        type: "Direct",
        origin: "bot:helper",
        taskId: "s1",
        correlationId: chatId,
        causationId: board.eventIdOf(messageId),
        payload: { action, branch: "main" },
      });
      if (!("caused" in outcome)) throw new Error("Expected command outcome");
      expect(outcome.caused.map((e) => e.type)).toEqual(action === "save" ? ["Rebased"] : []);
      expect(
        outcome.caused.every((e) => e.causationId === sent.id && e.workflowId === undefined),
      ).toBe(true);
      expect(router.snapshot()).toEqual([]);
    },
  );

  test.each([
    ["reject", "rejected", "cannot save", []],
    ["partial", "failed", "failed after save", ["Rebased"]],
  ] as const)(
    "direct command %s reports the failure and any saved events",
    async (action, status, reason, caused) => {
      const { chatId } = await service.open("helper");
      sessions.run({ taskId: "s1", chatId, bot: "helper" });
      const outcome = await service.runTool(chatId, "s1", "Direct", { action }, never);
      expect(outcome).toMatchObject({ status, reason });
      expect(outcome).not.toHaveProperty("result");
      if (!("caused" in outcome)) throw new Error("Expected command outcome");
      expect(outcome.caused.map((e) => e.type)).toEqual(caused);
    },
  );

  test("a slow command returns pending after 25 seconds without cancelling its handler", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const handler = vi.spyOn(directHandler, "handler").mockImplementationOnce(async () => {
      await gate;
      return { finished: true };
    });
    vi.useFakeTimers();
    try {
      const waiting = service.runTool(chatId, "s1", "Direct", { action: "read" }, never);
      await vi.advanceTimersByTimeAsync(25_000);
      const pending = await waiting;
      expect(pending).toMatchObject({ status: "pending", caused: [] });
      const sent = (await logged()).find((e) => e.id === pending.commandId)!;
      finish();
      expect(await router.awaitCommand(sent, never)).toMatchObject({
        status: "done",
        result: { finished: true },
      });
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      finish();
      vi.useRealTimers();
      handler.mockRestore();
    }
  });

  test("a direct command can also be handled by a workflow", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    expect(await service.runTool(chatId, "s1", "Rebase", { branch: "main" }, never)).toMatchObject({
      status: "done",
      result: { branch: "main" },
    });
  });

  test("direct commands validate input and session ownership before appending", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    await expect(service.runTool(chatId, "s1", "Direct", {}, never)).rejects.toThrow(
      ToolInputError,
    );
    await expect(
      service.runTool(chatId, "other", "Direct", { action: "read" }, never),
    ).rejects.toThrow(NotAChatSession);
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });

  test("runTool refuses a tool the bot lacks and input the schema rejects, with the issues", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    await expect(service.runTool(chatId, "s1", "deployFlow", {}, never)).rejects.toThrow(
      UnknownTool,
    );
    const rejected = service.runTool(chatId, "s1", "rebaseFlow", { branch: 7 }, never);
    await expect(rejected).rejects.toThrow(ToolInputError);
    await expect(rejected).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["branch"] })],
    });
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });

  test("a connection message opens a chat for its channel, then continues it, with the author", async () => {
    const receipt = async (messageId: string, content: string) =>
      (
        await log.append(
          inbox.create({
            connectionId: "team",
            messageId,
            channelId: "dm-1",
            authorId: "u1",
            author: { id: "u1", username: "ann", displayName: "Ann" },
            content,
          }),
          { origin: "connector:team" },
        )
      )[0]!;

    const first = await receipt("d1", "hello bot");
    await until(() => sessions.handed.length === 1, "the first message");
    const chat = board.forDiscordChannel("team", "dm-1")!;
    expect(chat.bot).toBe("helper");
    expect(sessions.handed[0]).toMatchObject({
      chatId: chat.chatId,
      content: "hello bot",
      author: { id: "u1", name: "Ann" },
    });
    const opened = (await logged()).find((e) => ChatOpened.is(e))!;
    expect(opened.causationId).toBe(first.id);
    const received = (await logged()).find((e) => ChatMessageReceived.is(e))!;
    expect(received.causationId).toBe(first.id);

    await receipt("d2", "again");
    await until(() => sessions.handed.length === 2, "the second message");
    expect(sessions.handed[1]!.chatId).toBe(chat.chatId);
    expect(board.all()).toHaveLength(1);
  });

  test("a bot message on a Discord chat is delivered in pieces, and a failed send is a warning", async () => {
    await log.append(
      inbox.create({
        connectionId: "team",
        messageId: "d1",
        channelId: "dm-1",
        authorId: "u1",
        author: { id: "u1", username: "ann" },
        content: "hi",
      }),
      { origin: "connector:team" },
    );
    await until(() => sessions.handed.length === 1, "the message");
    const { chatId, messageId } = sessions.handed[0]!;
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });

    await service.say(chatId, "s1", "one two three four five");
    await until(() => discord.sent.length === 3, "delivery in pieces");
    expect(discord.sent).toEqual([
      { channelId: "dm-1", content: "one two" },
      { channelId: "dm-1", content: "three four" },
      { channelId: "dm-1", content: "five" },
    ]);

    discord.failSend = true;
    await service.say(chatId, "s1", "again");
    await until(() => warn.mock.calls.some(([m]) => String(m).includes("delivery")), "the warning");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("gateway down"));
  });

  test("an API chat's messages go nowhere but the log", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    await service.say(chatId, "s1", "quiet");
    await tick();
    await tick();
    expect(discord.sent).toEqual([]);
  });
});
