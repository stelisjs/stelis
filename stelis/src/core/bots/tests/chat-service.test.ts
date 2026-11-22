import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type Mock,
} from "vite-plus/test";
import { z } from "zod";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import {
  buildCommandRegistry,
  command,
} from "../../eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  ChatToolFinished,
  ChatToolStarted,
  CommandRejected,
  stelisEvents,
  RunStarted,
  RunSucceeded,
} from "../../system/events/stelis-events.js";
import {
  SendBotReply,
  stelisCommands,
} from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  BotsHostedElsewhere,
  NotAChatSession,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownChatMessage,
  UnknownTool,
} from "../errors/bot-errors.js";
import { RunBoard } from "../../runs/services/run-board.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import {
  defineHandler,
  type HandlerDef,
  type StepExecutor,
} from "../../runs/definitions/reaction.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { defineBot, type ChatMessage } from "../definitions/bot.js";
import { ChatBoard } from "../services/chat-board.js";
import type { RunningSession } from "../services/bot-session-host.js";
import { ChatService, type ChatSessions } from "../services/chat-service.js";
import { sendBotReplyHandler } from "../handlers/chat-handlers.js";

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
    if (payload.action === "reject") {
      throw new Error("cannot save");
    }
    if (payload.action !== "read") {
      await emit(Rebased.create({ branch: payload.branch }));
    }
    if (payload.action === "partial") {
      throw new Error("failed after save");
    }
    return { branch: payload.branch };
  },
});
const Draw = command("Draw", z.object({}));
const Rebased = event("Rebased", z.object({ branch: z.string() }));
const rebaseHandler = defineHandler({
  trigger: Rebase,
  async handler(rebase, { emit }) {
    await emit(Rebased.create({ branch: rebase.payload.branch }));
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
  shown: string | undefined;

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
    _runId: string,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ) {
    const queued = this.queue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    return new Promise<ChatMessage | undefined>((resolve) => {
      this.waiter = resolve;
      if (options.timeoutMs !== undefined) {
        setTimeout(() => resolve(undefined), options.timeoutMs);
      }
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
    this.shown = undefined;
    for (const listener of this.listeners) {
      listener();
    }
    return had;
  }
  status(chatId: string) {
    const mine = this.running?.chatId === chatId;
    return {
      running: mine ? this.running!.runId : undefined,
      queued: this.queue.length,
      queuedMessageIds: this.queue.map((message) => message.messageId),
      waitingForMessage: mine && this.waiter !== undefined,
      activity: mine ? this.shown : undefined,
    };
  }
  activity(chatId: string, runId: string, text: string | undefined): boolean {
    if (this.running?.chatId !== chatId || this.running.runId !== runId) {
      return false;
    }
    this.shown = text;
    return true;
  }
  session(runId: string) {
    return this.running?.runId === runId ? this.running : undefined;
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  run({
    lastMessageId = "",
    ...session
  }: Omit<RunningSession, "lastMessageId"> & {
    lastMessageId?: string;
  }): void {
    this.running = { ...session, lastMessageId };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const never = new AbortController().signal;
const NOTICE_DELAY_MS = 10;
const pastNoticeDelay = () =>
  new Promise((resolve) => setTimeout(resolve, NOTICE_DELAY_MS * 3));

describe("ChatService", () => {
  let log: EventLog;
  let board: ChatBoard;
  let runBoard: RunBoard;
  let router: ReactionRouter;
  let sessions: FakeSessions;
  let service: ChatService;
  let warn: Mock<(message: string) => void>;
  let chatMessageHandler: HandlerDef;

  async function logged(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read({ kinds: ["event", "command"] })) {
      out.push(e);
    }
    return out;
  }

  async function until(predicate: () => boolean, what: string): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (predicate()) {
        return;
      }
      await tick();
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }

  beforeEach(async () => {
    const helper = defineBot({
      id: "helper",
      name: "Display name",
      newSession: "true",
      mcpTools: [Rebase, Direct],
    });
    const registry = buildEventRegistry({ ...stelisEvents, Rebased });
    log = new EventLog({
      store: new MemoryStore(),
      registry,
      commands: buildCommandRegistry({
        ...stelisCommands,
        Rebase,
        Direct,
        Draw,
      }),
    });
    warn = vi.fn<(message: string) => void>();
    board = new ChatBoard({ log, warn });
    await board.start();
    runBoard = new RunBoard({ log });
    await runBoard.start();
    const executor: StepExecutor = {
      run: () => Promise.reject(new Error("no steps here")),
      kill: () => Promise.resolve(),
    };
    chatMessageHandler = { ...sendBotReplyHandler };
    router = new ReactionRouter({
      log,
      handlers: [rebaseHandler, directHandler, chatMessageHandler],
      host: {
        get chats() {
          return service;
        },
      },
      executor,
      warn,
    });
    await router.start();
    sessions = new FakeSessions();
    service = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots: [helper],
      sessions,
      runBoard,
      router,
      warn,
      sessionFinishedDelayMs: NOTICE_DELAY_MS,
    });
    service.start();
  });

  afterEach(async () => {
    service.stop();
    await router.stop();
    runBoard.stop();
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
    await until(
      () => sessions.handed.length === 1,
      "the host to be handed the message",
    );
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

  async function startSession(
    chatId: string,
    runId: string,
    tags = {},
  ): Promise<void> {
    await log.append(
      RunStarted.create({
        runId,
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "helper", chatId, ...tags },
      }),
      { origin: "test", runId },
    );
    await until(() => runBoard.get(runId) !== undefined, "session start");
  }

  test("say sends a command under the session's lineage, caused by the message it answers", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "question");
    sessions.run({
      runId: "s1",
      chatId,
      bot: "helper",
      lastMessageId: messageId,
    });

    await expect(service.say(chatId, "s1", "answer")).resolves.toBeUndefined();
    await until(
      () => service.messages(chatId, undefined, "bot").length === 1,
      "reply delivery",
    );
    const sent = (await logged()).find((e) => ChatMessageSent.is(e))!;
    expect(sent.payload).toEqual({
      chatId,
      bot: "helper",
      messageId: expect.any(String),
      content: "answer",
    });
    expect(sent.runId).toBe("s1");
    expect(sent.correlationId).toBe(chatId);
    const command = (await logged()).find((e) => SendBotReply.is(e))!;
    expect(command).toMatchObject({
      kind: "command",
      runId: "s1",
      correlationId: chatId,
      causationId: board.eventIdOf(messageId),
      payload: { chatId, runId: "s1", content: "answer" },
    });
    expect(sent.causationId).toBe(command.id);
    expect(
      service.messages(chatId, messageId, "bot").map((m) => m.content),
    ).toEqual(["answer"]);
    await expect(service.say(chatId, "not-a-session", "x")).rejects.toThrow(
      NotAChatSession,
    );
  });

  test("a reply goes under a top-level message of its own chat", async () => {
    const { chatId } = await service.open("helper");
    const other = await service.open("helper");
    const { messageId: root } = await service.receive(chatId, "question");
    const { messageId: foreign } = await service.receive(
      other.chatId,
      "elsewhere",
    );
    const { messageId: reply } = await service.receive(chatId, "more", {
      threadId: root,
    });
    const thread = () => service.messages(chatId, undefined, undefined, root);
    await until(() => thread().length === 2, "the reply to fold");

    expect(thread()[1]).toMatchObject({ messageId: reply, threadId: root });
    for (const threadId of ["missing", foreign, reply]) {
      await expect(
        service.receive(chatId, "lost", { threadId }),
      ).rejects.toThrow(UnknownChatMessage);
    }
    expect(thread()).toHaveLength(2);
  });

  test("say from a thread's session, running or finished, replies in the thread", async () => {
    const { chatId } = await service.open("helper");
    const { messageId: root } = await service.receive(chatId, "question");
    sessions.run({ runId: "s1", chatId, threadId: root, bot: "helper" });
    await service.say(chatId, "s1", "answer");
    await startSession(chatId, "old", { threadId: root });
    await service.say(chatId, "old", "late");
    await until(
      () => service.messages(chatId, undefined, "bot", root).length === 2,
      "reply delivery",
    );

    const sent = (await logged()).filter((e) => ChatMessageSent.is(e));
    expect(sent.map((e) => [e.payload.content, e.payload.threadId])).toEqual([
      ["answer", root],
      ["late", root],
    ]);
  });

  test("a tool's handler replies in the chat with a file it wrote", async () => {
    const store = new MemoryAttachmentStore();
    const drawer = defineHandler({
      trigger: Draw,
      async handler(drawn, { attachments, sendCommand }) {
        const files = await attachments!.write([
          {
            filename: "tiles.png",
            mediaType: "image/png",
            open: async () =>
              (async function* () {
                yield Uint8Array.of(1);
              })(),
          },
        ]);
        await sendCommand(
          SendBotReply.create({
            chatId: drawn.correlationId,
            runId: drawn.runId!,
            content: "",
            attachments: files,
          }),
        );
      },
    });
    const drawing = new ReactionRouter({
      log,
      handlers: [drawer],
      executor: {
        run: () => Promise.reject(new Error("no steps here")),
        kill: async () => {},
      },
      attachments: store,
      warn,
    });
    await drawing.start();
    try {
      const { chatId } = await service.open("helper");
      const { messageId } = await service.receive(chatId, "draw it");
      sessions.run({
        runId: "s1",
        chatId,
        bot: "helper",
        lastMessageId: messageId,
      });
      await log.append(Draw.create({}), {
        origin: "bot:helper",
        runId: "s1",
        correlationId: chatId,
      });

      await until(
        () => service.messages(chatId, undefined, "bot").length === 1,
        "the drawing",
      );
      const [reply] = service.messages(chatId, undefined, "bot");
      expect(reply).toMatchObject({
        content: "",
        runId: "s1",
        attachments: [
          { filename: "tiles.png", mediaType: "image/png", size: 1 },
        ],
      });
      const { attachmentId } = reply!.attachments![0]!;
      expect(await store.read(attachmentId)).toEqual(Uint8Array.of(1));
    } finally {
      await drawing.stop();
    }
  });

  test("a tool call is recorded around its command, under the session's lineage, outside the messages", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "save please");
    sessions.run({
      runId: "s1",
      chatId,
      bot: "helper",
      lastMessageId: messageId,
    });

    const outcome = await service.runTool(
      chatId,
      "s1",
      "Direct",
      { action: "save" },
      never,
    );
    const events = await logged();
    const started = events.find((e) => ChatToolStarted.is(e))!;
    const finished = events.find((e) => ChatToolFinished.is(e))!;
    const sent = events.find((e) => e.id === outcome.commandId)!;
    expect(events.indexOf(started)).toBeLessThan(events.indexOf(sent));
    expect(events.indexOf(sent)).toBeLessThan(events.indexOf(finished));
    expect(started).toMatchObject({
      origin: "bot:helper",
      runId: "s1",
      correlationId: chatId,
      causationId: board.eventIdOf(messageId),
      payload: {
        chatId,
        bot: "helper",
        tool: "Direct",
        summary: "Direct",
        input: { action: "save" },
      },
    });
    expect(finished).toMatchObject({
      runId: "s1",
      correlationId: chatId,
      payload: { chatId, bot: "helper", callId: started.payload["callId"] },
    });
    expect(finished.payload["error"]).toBeUndefined();
    expect(finished.payload["output"]).toContain('"status": "done"');
    expect(finished.payload["durationMs"]).toEqual(expect.any(Number));
    expect(service.messages(chatId)).toHaveLength(1);
  });

  test("input the schema rejects is recorded as a failed call; a foreign session records nothing", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    await expect(
      service.runTool(chatId, "s1", "Direct", {}, never),
    ).rejects.toThrow(ToolInputError);
    const calls = (await logged()).filter(
      (e) => ChatToolStarted.is(e) || ChatToolFinished.is(e),
    );
    expect(calls.map((e) => e.type)).toEqual([
      "stelis.ChatToolStarted",
      "stelis.ChatToolFinished",
    ]);
    expect(calls.find((e) => ChatToolFinished.is(e))!.payload.error).toMatch(
      /Direct/,
    );
    await expect(
      service.runTool(chatId, "other", "Direct", { action: "read" }, never),
    ).rejects.toThrow(NotAChatSession);
    expect(
      (await logged()).filter(
        (e) => ChatToolStarted.is(e) || ChatToolFinished.is(e),
      ),
    ).toHaveLength(2);
  });

  test("say resolves before the handler runs; the reply lands once the router delivers it", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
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
      await until(
        () => service.messages(chatId, undefined, "bot").length === 1,
        "reply delivery",
      );
      expect(reply).toHaveBeenCalledTimes(1);
    } finally {
      gate.resolve();
      reply.mockRestore();
    }
  });

  test("a reply for a session of another chat is rejected in the log and adds no message", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    const [command] = await log.append(
      SendBotReply.create({ chatId, runId: "foreign", content: "misdirected" }),
      { origin: "test", runId: "foreign", correlationId: chatId },
    );
    expect(await router.awaitCommand(command!, never)).toMatchObject({
      status: "rejected",
    });
    const rejected = (await logged()).find(
      (e) => CommandRejected.is(e) && e.causationId === command!.id,
    );
    expect(rejected).toBeDefined();
    expect(service.messages(chatId)).toEqual([]);
  });

  test("say still reports a failure to save the command", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    const append = vi
      .spyOn(log, "append")
      .mockRejectedValueOnce(new Error("store unavailable"));
    try {
      await expect(service.say(chatId, "s1", "answer")).rejects.toThrow(
        "store unavailable",
      );
      expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    } finally {
      append.mockRestore();
    }
  });

  test("done ends a silent session, then appends one notice after the delay", async () => {
    const { chatId } = await service.open("helper");
    await startSession(chatId, "s1");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    expect(await service.done(chatId, "s1")).toEqual({ done: true });
    expect(sessions.finished).toEqual([chatId]);
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    await until(
      () => service.messages(chatId, undefined, "bot").length === 1,
      "notice delivery",
    );
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([
      expect.objectContaining({
        payload: {
          chatId,
          runId: "s1",
          content: "Session finished",
          notice: "session-finished",
        },
      }),
    ]);
    expect(service.messages(chatId, undefined, "bot")[0]).toMatchObject({
      notice: "session-finished",
      runId: "s1",
    });
    expect(await service.done(chatId, "s1")).toEqual({ done: false });
    await expect(service.done(chatId, "not-a-session")).rejects.toThrow(
      NotAChatSession,
    );
  });

  test.each(["answer", "Still working..."])(
    "done adds no notice after a reply: %s",
    async (content) => {
      const { chatId } = await service.open("helper");
      sessions.run({ runId: "s1", chatId, bot: "helper" });
      await service.say(chatId, "s1", content);
      await until(
        () => service.messages(chatId, undefined, "bot").length === 1,
        "reply delivery",
      );
      expect(await service.done(chatId, "s1")).toEqual({ done: true });
      await pastNoticeDelay();
      expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(
        1,
      );
      expect(sessions.finished).toEqual([chatId]);
    },
  );

  test("a reply still in its handler when the session ends gets no notice", async () => {
    const { chatId } = await service.open("helper");
    await startSession(chatId, "s1");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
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
      expect(service.messages(chatId).map((m) => m.content)).toEqual([
        "answer",
      ]);
      expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(
        1,
      );
    } finally {
      gate.resolve();
      reply.mockRestore();
    }
  });

  test.each(["s1", "another-session"])(
    "done counts only replies from its own session: %s",
    async (replySession) => {
      const { chatId } = await service.open("helper");
      await startSession(chatId, "s1");
      sessions.run({ runId: "s1", chatId, bot: "helper" });
      await log.append(
        ChatMessageSent.create({
          bot: "helper",
          chatId,
          messageId: "earlier",
          content: "Finished work",
        }),
        { origin: "bot:helper", runId: replySession },
      );
      await service.receive(chatId, "thanks");
      expect(await service.done(chatId, "s1")).toEqual({ done: true });
      await pastNoticeDelay();
      await until(
        () =>
          service.messages(chatId, undefined, "bot").length ===
          (replySession === "s1" ? 1 : 2),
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
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    expect(await service.done(chatId, "s1")).toEqual({ done: true });
    const append = vi
      .spyOn(log, "append")
      .mockRejectedValueOnce(new Error("store unavailable"));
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
    await startSession(chatId, "s1");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    const deferDone = vi.fn();
    await service.done(chatId, "s1", deferDone);
    await service.done(chatId, "s1", deferDone);
    await until(
      () => service.messages(chatId, undefined, "bot").length === 1,
      "notice delivery",
    );
    await service.done(chatId, "s1", deferDone);
    await pastNoticeDelay();
    expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual([chatId]);
  });

  test("done from an older session does not end its replacement", async () => {
    const { chatId } = await service.open("helper");
    await startSession(chatId, "old");
    sessions.run({ runId: "new", chatId, bot: "helper" });
    expect(await service.done(chatId, "old")).toEqual({ done: false });
    expect(sessions.running?.runId).toBe("new");
    expect(service.messages(chatId)).toEqual([]);
  });

  test("defers done until the response finishes and never ends a replacement session", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    const deferDone = vi.fn();
    expect(await service.done(chatId, "s1", deferDone)).toEqual({ done: true });
    expect(sessions.finished).toEqual([]);
    expect(deferDone).toHaveBeenCalledTimes(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual([chatId]);

    sessions.run({ runId: "s2", chatId, bot: "helper" });
    await service.done(chatId, "s2", deferDone);
    sessions.run({ runId: "s3", chatId, bot: "helper" });
    deferDone.mock.calls[1]![0]();
    expect(sessions.finished).toEqual([chatId]);
    expect(sessions.running?.runId).toBe("s3");
  });

  test("a finished session of the chat may still say, known from the run board", async () => {
    const { chatId } = await service.open("helper");
    await startSession(chatId, "old");
    await log.append(
      RunSucceeded.create({ runId: "old", data: { exitCode: 0 } }),
      {
        origin: "bot:helper",
        runId: "old",
      },
    );
    await until(
      () => runBoard.get("old")?.status === "succeeded",
      "session completion",
    );
    await service.say(chatId, "old", "late");
    await until(
      () => service.messages(chatId).length === 1,
      "late reply delivery",
    );
  });

  test("wait resolves on the next message from one side, on a status change, or pending", async () => {
    const { chatId } = await service.open("helper");
    const pending = service.wait(chatId, { from: "bot", timeoutMs: 20 });
    expect(await pending).toEqual({ pending: true });

    const waiting = service.wait(chatId, { from: "bot", timeoutMs: 5_000 });
    const { messageId: userMessage } = await service.receive(
      chatId,
      "ignored by a from=bot wait",
    );
    sessions.run({
      runId: "s1",
      chatId,
      bot: "helper",
      lastMessageId: userMessage,
    });
    await service.say(chatId, "s1", "reply");
    const received = await waiting;
    expect(received).toMatchObject({ message: { content: "reply" } });
    if (!("message" in received)) {
      throw new Error("Expected the delivered reply");
    }
    const { messageId } = received.message;

    expect(
      await service.wait(chatId, {
        after: messageId,
        from: "bot",
        status: "idle",
        timeoutMs: 20,
      }),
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
    sessions.run({ runId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    const next = service.wait(chatId, { runId: "s1", timeoutMs: 5_000 });
    expect(service.get(chatId)).toMatchObject({
      status: "running",
      running: "s1",
      waitingForMessage: true,
    });
    const { messageId } = await service.receive(chatId, "follow-up");
    expect(await next).toMatchObject({ message: { messageId, from: "user" } });
    expect(service.get(chatId)).toMatchObject({
      status: "running",
      waitingForMessage: false,
    });
    await expect(service.wait(chatId, { runId: "other" })).rejects.toThrow(
      NotAChatSession,
    );
  });

  test("activity is part of the summary for the running session only", async () => {
    const { chatId } = await service.open("helper");
    expect(service.activity(chatId, "s1", "Bash: npm test")).toEqual({
      shown: false,
    });
    expect(service.get(chatId)).not.toHaveProperty("activity");
    sessions.run({ runId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    expect(service.activity(chatId, "s1", "Bash: npm test")).toEqual({
      shown: true,
    });
    expect(service.get(chatId)).toMatchObject({
      running: "s1",
      activity: "Bash: npm test",
    });
    expect(service.activity(chatId, "s1", undefined)).toEqual({ shown: true });
    expect(service.get(chatId)).not.toHaveProperty("activity");
    expect(() => service.activity("nope", "s1", "Read: a.md")).toThrow(
      UnknownChat,
    );
  });

  test("stop kills the running session and says whether there was one", async () => {
    const { chatId } = await service.open("helper");
    expect(service.stopChat(chatId)).toEqual({ stopped: false });
    sessions.run({ runId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    expect(service.stopChat(chatId)).toEqual({ stopped: true });
    expect(sessions.stopped).toEqual([chatId, chatId]);
  });

  test("runTool sends the command under the session's lineage and returns its outcome", async () => {
    const { chatId } = await service.open("helper");
    const { messageId } = await service.receive(chatId, "rebase please");
    sessions.run({
      runId: "s1",
      chatId,
      bot: "helper",
      lastMessageId: messageId,
    });

    const started = await service.runTool(
      chatId,
      "s1",
      "Rebase",
      { branch: "main" },
      never,
    );
    const sent = (await logged()).find((e) => e.kind === "command")!;
    expect(sent.id).toBe(started.commandId);
    expect(sent.type).toBe("Rebase");
    expect(sent.payload).toEqual({ branch: "main" });
    expect(sent.runId).toBe("s1");
    expect(sent.correlationId).toBe(chatId);
    expect(sent.causationId).toBe(board.eventIdOf(messageId));
    expect(started).toMatchObject({
      status: "done",
      caused: [
        expect.objectContaining({
          type: "Rebased",
          payload: { branch: "main" },
        }),
      ],
    });
  });

  test.each(["read", "save"])(
    "direct command %s returns its result",
    async (action) => {
      const { chatId } = await service.open("helper");
      const { messageId } = await service.receive(chatId, "save please");
      sessions.run({
        runId: "s1",
        chatId,
        bot: "helper",
        lastMessageId: messageId,
      });
      const outcome = await service.runTool(
        chatId,
        "s1",
        "Direct",
        { action, branch: " main " },
        never,
      );
      expect(outcome).toMatchObject({
        status: "done",
        result: { branch: "main" },
      });
      const sent = (await logged()).find((e) => e.id === outcome.commandId)!;
      expect(sent).toMatchObject({
        kind: "command",
        type: "Direct",
        origin: "bot:helper",
        runId: "s1",
        correlationId: chatId,
        causationId: board.eventIdOf(messageId),
        payload: { action, branch: "main" },
      });
      if (!("caused" in outcome)) {
        throw new Error("Expected command outcome");
      }
      expect(outcome.caused.map((e) => e.type)).toEqual(
        action === "save" ? ["Rebased"] : [],
      );
      expect(
        outcome.caused.every(
          (e) => e.causationId === sent.id && e.processManagerId === undefined,
        ),
      ).toBe(true);
      expect(router.inFlight()).toEqual([]);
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
      sessions.run({ runId: "s1", chatId, bot: "helper" });
      const outcome = await service.runTool(
        chatId,
        "s1",
        "Direct",
        { action },
        never,
      );
      expect(outcome).toMatchObject({ status, reason });
      expect(outcome).not.toHaveProperty("result");
      if (!("caused" in outcome)) {
        throw new Error("Expected command outcome");
      }
      expect(outcome.caused.map((e) => e.type)).toEqual(caused);
    },
  );

  test("a slow command tool waits for its handler however long it takes", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const handler = vi
      .spyOn(directHandler, "handler")
      .mockImplementationOnce(async () => {
        await gate;
        return { finished: true };
      });
    vi.useFakeTimers();
    try {
      let settled: unknown;
      const waiting = service
        .runTool(chatId, "s1", "Direct", { action: "read" }, never)
        .then((outcome) => (settled = outcome));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(settled).toBeUndefined();
      finish();
      expect(await waiting).toMatchObject({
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

  test("direct commands validate input and session ownership before appending", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper" });
    await expect(
      service.runTool(chatId, "s1", "Direct", {}, never),
    ).rejects.toThrow(ToolInputError);
    await expect(
      service.runTool(chatId, "other", "Direct", { action: "read" }, never),
    ).rejects.toThrow(NotAChatSession);
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });

  test("runTool refuses a tool the bot lacks and input the schema rejects, with the issues", async () => {
    const { chatId } = await service.open("helper");
    sessions.run({ runId: "s1", chatId, bot: "helper", lastMessageId: "m0" });
    await expect(
      service.runTool(chatId, "s1", "deployFlow", {}, never),
    ).rejects.toThrow(UnknownTool);
    const rejected = service.runTool(
      chatId,
      "s1",
      "Rebase",
      { branch: 7 },
      never,
    );
    await expect(rejected).rejects.toThrow(ToolInputError);
    await expect(rejected).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["branch"] })],
    });
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });
});

describe("ChatService in a process that hosts no bots", () => {
  let log: EventLog;
  let board: ChatBoard;
  let runBoard: RunBoard;
  let attachments: MemoryAttachmentStore;
  let service: ChatService;

  beforeEach(async () => {
    log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(stelisEvents),
      commands: buildCommandRegistry(stelisCommands),
    });
    board = new ChatBoard({ log });
    await board.start();
    runBoard = new RunBoard({ log });
    await runBoard.start();
    attachments = new MemoryAttachmentStore();
    service = new ChatService({
      attachments,
      log,
      board,
      bots: [defineBot({ id: "helper", name: "Helper", newSession: "true" })],
      runBoard,
    });
  });

  afterEach(() => {
    runBoard.stop();
    board.stop();
  });

  test("reads a chat's status from its bot session runs and wakes a wait when one starts", async () => {
    const { chatId } = await service.open("helper");
    expect(service.get(chatId)).toMatchObject({ status: "idle", queued: 0 });

    const waited = service.wait(chatId, { status: "idle", timeoutMs: 5_000 });
    await log.append(
      RunStarted.create({
        runId: "s1",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { chatId },
      }),
      { origin: "test", runId: "s1" },
    );
    expect(await waited).toEqual({ status: "running", running: "s1" });
    expect(service.list("helper")).toEqual([
      expect.objectContaining({ chatId, status: "running", running: "s1" }),
    ]);

    await log.append(RunSucceeded.create({ runId: "s1", data: {} }), {
      origin: "test",
      runId: "s1",
    });
    await vi.waitFor(() => expect(service.get(chatId).status).toBe("idle"));
  });

  test("refuses what needs a session host, and keeps no uploaded file", async () => {
    const { chatId } = await service.open("helper");
    const files = (async function* () {
      yield {
        filename: "a.txt",
        mediaType: "text/plain",
        open: async () =>
          (async function* () {
            yield new TextEncoder().encode("a");
          })(),
      };
    })();

    await expect(
      service.receiveUpload(chatId, { content: "hi", files }),
    ).rejects.toThrow(BotsHostedElsewhere);
    await expect(service.receive(chatId, "hi")).rejects.toThrow(
      BotsHostedElsewhere,
    );
    expect(() => service.stopChat(chatId)).toThrow(BotsHostedElsewhere);
    expect(() => service.start()).toThrow(BotsHostedElsewhere);
    expect(service.messages(chatId)).toEqual([]);
    expect(attachments.files.size).toBe(0);
  });
});
