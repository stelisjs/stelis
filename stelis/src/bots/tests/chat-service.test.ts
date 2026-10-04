// The service against a real log, board and router, with the session host
// replaced by a fake that records what it is handed: everything here is about
// what lands on the log and what comes back, not about PTYs.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { AttachmentStore } from "../attachment-store.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  CommandRejected,
  SendBotReply,
  stelisCommands,
  stelisEvents,
  TaskDispatched,
  TaskSucceeded,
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
import { sendChatMessageHandler, sendBotReplyHandler } from "../send-chat-message.js";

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
const NOTICE_DELAY_MS = 10;
const pastNoticeDelay = () => new Promise((resolve) => setTimeout(resolve, NOTICE_DELAY_MS * 3));

describe("ChatService", () => {
  let log: EventLog;
  let board: ChatBoard;
  let taskBoard: TaskBoard;
  let router: WorkflowRouter;
  let sessions: FakeSessions;
  let service: ChatService;
  let warn: ReturnType<typeof vi.fn>;
  let chatMessageHandler: ReturnType<typeof sendChatMessageHandler>;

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
    const helper = defineBot({
      id: "helper",
      name: "Display name",
      newSession: "true",
      mcpTools: [rebaseFlow, Direct, Rebase],
    });
    const registry = buildEventRegistry({ ...stelisEvents, Rebased });
    log = new EventLog({
      store: new MemoryStore(),
      registry,
      commands: buildCommandRegistry({ ...stelisCommands, Rebase, Direct }),
    });
    warn = vi.fn();
    board = new ChatBoard({ log, warn });
    await board.start();
    taskBoard = new TaskBoard({ log });
    await taskBoard.start();
    const executor: StepExecutor = { run: () => Promise.reject(new Error("no steps here")) };
    chatMessageHandler = sendBotReplyHandler(() => service);
    router = new WorkflowRouter({
      log,
      workflows: [rebaseFlow],
      handlers: [directHandler, chatMessageHandler],
      executor,
      warn,
    });
    await router.start();
    sessions = new FakeSessions();
    service = new ChatService({
      attachments: new AttachmentStore(process.cwd()),
      log,
      board,
      bots: [helper],
      sessions,
      taskBoard,
      workflows: router,
      warn,
      sessionFinishedDelayMs: NOTICE_DELAY_MS,
    });
    service.start();
  });

  afterEach(async () => {
    service.stop();
    await router.stop();
    taskBoard.stop();
    board.stop();
  });

  test("opens a chat for a bot with the chat id as correlation, and refuses an unknown bot", async () => {
    const { chatId } = await service.open("helper");
    const opened = (await logged()).find((e) => ChatOpened.is(e))!;
    expect(opened.payload).toEqual({ chatId, bot: "helper" });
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

  async function dispatchSession(chatId: string, taskId: string): Promise<void> {
    await log.append(
      TaskDispatched.create({
        taskId,
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: "helper", chatId },
      }),
      { origin: "test", taskId },
    );
    await until(() => taskBoard.get(taskId) !== undefined, "session dispatch");
  }

  test("say sends a command under the session's lineage, caused by the message it answers", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "question");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: messageId });

    await expect(service.say(chatId, "s1", "answer")).resolves.toBeUndefined();
    await until(() => service.messages(chatId, undefined, "bot").length === 1, "reply delivery");
    const sent = (await logged()).find((e) => ChatMessageSent.is(e))!;
    expect(sent.payload).toEqual({
      chatId,
      bot: "helper",
      messageId: expect.any(String),
      content: "answer",
    });
    expect(sent.taskId).toBe("s1");
    expect(sent.correlationId).toBe(chatId);
    const command = (await logged()).find((e) => SendBotReply.is(e))!;
    expect(command).toMatchObject({
      kind: "command",
      taskId: "s1",
      correlationId: chatId,
      causationId: board.eventIdOf(messageId),
      payload: { chatId, taskId: "s1", content: "answer" },
    });
    expect(sent.causationId).toBe(command.id);
    expect(service.messages(chatId, messageId, "bot").map((m) => m.content)).toEqual(["answer"]);
    await expect(service.say(chatId, "not-a-session", "x")).rejects.toThrow(NotAChatSession);
  });

  test("say resolves before the handler runs; the reply lands once the router delivers it", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const gate = Promise.withResolvers<void>();
    const handle = chatMessageHandler.handler;
    const reply = vi
      .spyOn(chatMessageHandler, "handler")
      .mockImplementationOnce(async (...args) => {
        await gate.promise;
        return handle(...args);
      });
    try {
      await service.say(chatId, "s1", "answer");
      expect(service.messages(chatId)).toEqual([]);
      gate.resolve();
      await until(() => service.messages(chatId, undefined, "bot").length === 1, "reply delivery");
      expect(reply).toHaveBeenCalledTimes(1);
    } finally {
      gate.resolve();
      reply.mockRestore();
    }
  });

  test("a reply for a session of another chat is rejected in the log and adds no message", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const [command] = await log.append(
      SendBotReply.create({ chatId, taskId: "foreign", content: "misdirected" }),
      { origin: "test", taskId: "foreign", correlationId: chatId },
    );
    expect(await router.awaitCommand(command!, never)).toMatchObject({ status: "rejected" });
    const rejected = (await logged()).find(
      (e) => CommandRejected.is(e) && e.causationId === command!.id,
    );
    expect(rejected).toBeDefined();
    expect(service.messages(chatId)).toEqual([]);
  });

  test("say still reports a failure to save the command", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const append = vi.spyOn(log, "append").mockRejectedValueOnce(new Error("store unavailable"));
    try {
      await expect(service.say(chatId, "s1", "answer")).rejects.toThrow("store unavailable");
      expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    } finally {
      append.mockRestore();
    }
  });

  test("done ends a silent session, then appends one notice after the delay", async () => {
    const { chatId } = await service.open("helper");
    await dispatchSession(chatId, "s1");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    expect(await service.done(chatId, "s1")).toEqual({ done: true });
    expect(sessions.finished).toEqual([chatId]);
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    await until(() => service.messages(chatId, undefined, "bot").length === 1, "notice delivery");
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([
      expect.objectContaining({
        payload: {
          chatId,
          taskId: "s1",
          content: "Session finished",
          notice: "session-finished",
        },
      }),
    ]);
    expect(service.messages(chatId, undefined, "bot")[0]).toMatchObject({
      notice: "session-finished",
      taskId: "s1",
    });
    expect(await service.done(chatId, "s1")).toEqual({ done: false });
    await expect(service.done(chatId, "not-a-session")).rejects.toThrow(NotAChatSession);
  });

  test.each(["answer", "Still working..."])(
    "done adds no notice after a reply: %s",
    async (content) => {
      const { chatId } = await service.open("helper");
      sessions.run({ taskId: "s1", chatId, bot: "helper" });
      await service.say(chatId, "s1", content);
      await until(() => service.messages(chatId, undefined, "bot").length === 1, "reply delivery");
      expect(await service.done(chatId, "s1")).toEqual({ done: true });
      await pastNoticeDelay();
      expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(1);
      expect(sessions.finished).toEqual([chatId]);
    },
  );

  test("a reply still in its handler when the session ends gets no notice", async () => {
    const { chatId } = await service.open("helper");
    await dispatchSession(chatId, "s1");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const gate = Promise.withResolvers<void>();
    const handle = chatMessageHandler.handler;
    const reply = vi
      .spyOn(chatMessageHandler, "handler")
      .mockImplementationOnce(async (...args) => {
        await gate.promise;
        return handle(...args);
      });
    try {
      await service.say(chatId, "s1", "answer");
      expect(await service.done(chatId, "s1")).toEqual({ done: true });
      expect(service.messages(chatId)).toEqual([]);
      gate.resolve();
      await pastNoticeDelay();
      expect(service.messages(chatId).map((m) => m.content)).toEqual(["answer"]);
      expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(1);
    } finally {
      gate.resolve();
      reply.mockRestore();
    }
  });

  test.each(["s1", "another-session"])(
    "done counts only replies from its own session: %s",
    async (replySession) => {
      const { chatId } = await service.open("helper");
      await dispatchSession(chatId, "s1");
      sessions.run({ taskId: "s1", chatId, bot: "helper" });
      await log.append(
        ChatMessageSent.create({
          bot: "helper",
          chatId,
          messageId: "earlier",
          content: "Finished work",
        }),
        { origin: "bot:helper", taskId: replySession },
      );
      await service.receive(chatId, "thanks");
      expect(await service.done(chatId, "s1")).toEqual({ done: true });
      await pastNoticeDelay();
      await until(
        () => service.messages(chatId, undefined, "bot").length === (replySession === "s1" ? 1 : 2),
        "notice delivery",
      );
      const notices = (await logged()).filter(
        (e) => SendBotReply.is(e) && e.payload.notice === "session-finished",
      );
      expect(notices).toHaveLength(replySession === "s1" ? 0 : 1);
    },
  );

  test("a notice that cannot be saved is warned about", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    expect(await service.done(chatId, "s1")).toEqual({ done: true });
    const append = vi.spyOn(log, "append").mockRejectedValueOnce(new Error("store unavailable"));
    try {
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'Bot session "s1" could not post its notice: store unavailable',
        ),
      );
      expect(service.messages(chatId)).toEqual([]);
    } finally {
      append.mockRestore();
    }
  });

  test("repeated deferred dones post one notice", async () => {
    const { chatId } = await service.open("helper");
    await dispatchSession(chatId, "s1");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const deferDone = vi.fn();
    await service.done(chatId, "s1", deferDone);
    await service.done(chatId, "s1", deferDone);
    await until(() => service.messages(chatId, undefined, "bot").length === 1, "notice delivery");
    await service.done(chatId, "s1", deferDone);
    await pastNoticeDelay();
    expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual([chatId]);
  });

  test("done from an older session does not end its replacement", async () => {
    const { chatId } = await service.open("helper");
    await dispatchSession(chatId, "old");
    sessions.run({ taskId: "new", chatId, bot: "helper" });
    expect(await service.done(chatId, "old")).toEqual({ done: false });
    expect(sessions.running?.taskId).toBe("new");
    expect(service.messages(chatId)).toEqual([]);
  });

  test("defers done until the response finishes and never ends a replacement session", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ taskId: "s1", chatId, bot: "helper" });
    const deferDone = vi.fn();
    expect(await service.done(chatId, "s1", deferDone)).toEqual({ done: true });
    expect(sessions.finished).toEqual([]);
    expect(deferDone).toHaveBeenCalledTimes(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual([chatId]);

    sessions.run({ taskId: "s2", chatId, bot: "helper" });
    await service.done(chatId, "s2", deferDone);
    sessions.run({ taskId: "s3", chatId, bot: "helper" });
    deferDone.mock.calls[1]![0]();
    expect(sessions.finished).toEqual([chatId]);
    expect(sessions.running?.taskId).toBe("s3");
  });

  test("a finished session of the chat may still say, known from the task board", async () => {
    const { chatId } = await service.open("helper");
    await dispatchSession(chatId, "old");
    await log.append(TaskSucceeded.create({ taskId: "old", data: { exitCode: 0 } }), {
      origin: "bot:helper",
      taskId: "old",
    });
    await until(() => taskBoard.get("old")?.status === "succeeded", "session completion");
    await service.say(chatId, "old", "late");
    await until(() => service.messages(chatId).length === 1, "late reply delivery");
  });

  test("wait resolves on the next message from one side, on a status change, or pending", async () => {
    const { chatId } = await service.open("helper");
    const pending = service.wait(chatId, { from: "bot", timeoutMs: 20 });
    expect(await pending).toEqual({ pending: true });

    const waiting = service.wait(chatId, { from: "bot", timeoutMs: 5_000 });
    const { messageId: userMessage } = await service.receive(chatId, "ignored by a from=bot wait");
    sessions.run({ taskId: "s1", chatId, bot: "helper", lastMessageId: userMessage });
    await service.say(chatId, "s1", "reply");
    const received = await waiting;
    expect(received).toMatchObject({ message: { content: "reply" } });
    if (!("message" in received)) throw new Error("Expected the delivered reply");
    const { messageId } = received.message;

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
});
