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
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelToolFinished,
  ChannelToolStarted,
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
  NotABotSession,
  NotSubscribed,
  ToolInputError,
  UnknownBot,
  UnknownChannel,
  UnknownMessage,
  UnknownTool,
} from "../errors/bot-errors.js";
import { RunBoard } from "../../runs/services/run-board.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import {
  defineHandler,
  type Emit,
  type HandlerDef,
  type StepExecutor,
} from "../../runs/definitions/reaction.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { defineBot, type ChannelMessage } from "../definitions/bot.js";
import { defineChannel } from "../definitions/channel.js";
import { defineWorkflow } from "../../workflows/definitions/workflow.js";
import { ChannelBoard } from "../services/channel-board.js";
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
  readonly handed: { bot: string; message: ChannelMessage }[] = [];
  readonly queue: ChannelMessage[] = [];
  running: RunningSession | undefined;
  stopped: string[] = [];
  finished: string[] = [];
  readonly listeners = new Set<() => void>();
  shown: string | undefined;

  received(bot: string, message: ChannelMessage): void {
    this.handed.push({ bot, message });
    if (this.running !== undefined) {
      this.queue.push(message);
    }
  }
  stopSession(channelId: string): boolean {
    this.stopped.push(channelId);
    return this.#end();
  }
  done(runId: string): boolean {
    this.finished.push(runId);
    return this.running?.runId === runId && this.#end();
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
  status(channelId: string) {
    const mine = this.running?.channelId === channelId;
    return {
      running: mine ? this.running!.runId : undefined,
      queued: this.queue.length,
      queuedMessageIds: this.queue.map((message) => message.messageId),
      activity: mine ? this.shown : undefined,
    };
  }
  activity(runId: string, text: string | undefined): boolean {
    if (this.running?.runId !== runId) {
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
  let board: ChannelBoard;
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
    board = new ChannelBoard({ log, warn });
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
    await service.start();
  });

  afterEach(async () => {
    service.stop();
    await router.stop();
    runBoard.stop();
    board.stop();
  });

  test("opens a direct message with the one bot subscribed on all, the channel id as correlation, and refuses an unknown bot", async () => {
    const { channelId } = await service.open("helper");
    const opened = (await logged()).find((e) => ChannelOpened.is(e))!;
    expect(opened.payload).toEqual({
      channelId,
      name: "Display name",
      bots: [{ bot: "helper", notify: "all" }],
      direct: true,
    });
    expect(opened.correlationId).toBe(channelId);
    expect(opened.origin).toBe("bot:helper");
    expect(service.get(channelId)).toMatchObject({
      channelId,
      name: "Display name",
      bots: [{ bot: "helper", notify: "all" }],
      status: "idle",
      queued: 0,
      messages: 0,
    });
    expect(service.list("helper")).toHaveLength(1);
    expect(service.list("other")).toEqual([]);
    await expect(service.open("other")).rejects.toThrow(UnknownBot);
    expect(() => service.get("nope")).toThrow(UnknownChannel);
  });

  test("a received message is recorded and handed to the session host once folded", async () => {
    const { channelId } = await service.open("helper");
    const { messageId } = await service.receive(channelId, "hi there");
    await until(
      () => sessions.handed.length === 1,
      "the host to be handed the message",
    );
    expect(sessions.handed[0]).toMatchObject({
      bot: "helper",
      message: { messageId, channelId, authorId: "user", content: "hi there" },
    });
    const received = (await logged()).find((e) =>
      ChannelMessageReceived.is(e),
    )!;
    expect(received.correlationId).toBe(channelId);
    expect(service.messages(channelId)).toHaveLength(1);
  });

  async function startSession(
    channelId: string,
    runId: string,
    tags = {},
  ): Promise<void> {
    await log.append(
      RunStarted.create({
        runId,
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "helper", channelId, ...tags },
      }),
      { origin: "test", runId },
    );
    await until(() => runBoard.get(runId) !== undefined, "session start");
  }

  test("reply sends a command under the session's lineage, caused by the message it answers", async () => {
    const { channelId } = await service.open("helper");
    const { messageId } = await service.receive(channelId, "question");
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: messageId,
    });

    await expect(service.reply("s1", "answer")).resolves.toBeUndefined();
    await until(
      () => service.messages(channelId, undefined, "helper").length === 1,
      "reply delivery",
    );
    const sent = (await logged()).find((e) => ChannelMessageSent.is(e))!;
    expect(sent.payload).toEqual({
      channelId,
      authorId: "helper",
      messageId: expect.any(String),
      content: "answer",
      mentions: [],
    });
    expect(sent.runId).toBe("s1");
    expect(sent.correlationId).toBe(channelId);
    const command = (await logged()).find((e) => SendBotReply.is(e))!;
    expect(command).toMatchObject({
      kind: "command",
      runId: "s1",
      correlationId: channelId,
      causationId: board.eventIdOf(messageId),
      payload: { channelId, runId: "s1", content: "answer" },
    });
    expect(sent.causationId).toBe(command.id);
    expect(
      service.messages(channelId, messageId, "helper").map((m) => m.content),
    ).toEqual(["answer"]);
    await expect(service.reply("not-a-session", "x")).rejects.toThrow(
      NotABotSession,
    );
  });

  test("a reply goes under a top-level message of its own chat", async () => {
    const { channelId } = await service.open("helper");
    const other = await service.open("helper");
    const { messageId: root } = await service.receive(channelId, "question");
    const { messageId: foreign } = await service.receive(
      other.channelId,
      "elsewhere",
    );
    const { messageId: reply } = await service.receive(channelId, "more", {
      threadId: root,
    });
    const thread = () =>
      service.messages(channelId, undefined, undefined, root);
    await until(() => thread().length === 2, "the reply to fold");

    expect(thread()[1]).toMatchObject({ messageId: reply, threadId: root });
    for (const threadId of ["missing", foreign, reply]) {
      await expect(
        service.receive(channelId, "lost", { threadId }),
      ).rejects.toThrow(UnknownMessage);
    }
    expect(thread()).toHaveLength(2);
  });

  test("say from a thread's session, running or finished, replies in the thread", async () => {
    const { channelId } = await service.open("helper");
    const { messageId: root } = await service.receive(channelId, "question");
    sessions.run({ runId: "s1", channelId, threadId: root, bot: "helper" });
    await service.reply("s1", "answer");
    await startSession(channelId, "old", { threadId: root });
    await service.reply("old", "late");
    await until(
      () => service.messages(channelId, undefined, "helper", root).length === 2,
      "reply delivery",
    );

    const sent = (await logged()).filter((e) => ChannelMessageSent.is(e));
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
            channelId: drawn.correlationId,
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
      const { channelId } = await service.open("helper");
      const { messageId } = await service.receive(channelId, "draw it");
      sessions.run({
        runId: "s1",
        channelId,
        bot: "helper",
        lastMessageId: messageId,
      });
      await log.append(Draw.create({}), {
        origin: "bot:helper",
        runId: "s1",
        correlationId: channelId,
      });

      await until(
        () => service.messages(channelId, undefined, "helper").length === 1,
        "the drawing",
      );
      const [reply] = service.messages(channelId, undefined, "helper");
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
    const { channelId } = await service.open("helper");
    const { messageId } = await service.receive(channelId, "save please");
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: messageId,
    });

    const outcome = await service.runTool(
      "s1",
      "Direct",
      { action: "save" },
      never,
    );
    const events = await logged();
    const started = events.find((e) => ChannelToolStarted.is(e))!;
    const finished = events.find((e) => ChannelToolFinished.is(e))!;
    const sent = events.find((e) => e.id === outcome.commandId)!;
    expect(events.indexOf(started)).toBeLessThan(events.indexOf(sent));
    expect(events.indexOf(sent)).toBeLessThan(events.indexOf(finished));
    expect(started).toMatchObject({
      origin: "bot:helper",
      runId: "s1",
      correlationId: channelId,
      causationId: board.eventIdOf(messageId),
      payload: {
        channelId,
        bot: "helper",
        tool: "Direct",
        summary: "Direct",
        input: { action: "save" },
      },
    });
    expect(finished).toMatchObject({
      runId: "s1",
      correlationId: channelId,
      payload: { channelId, bot: "helper", callId: started.payload["callId"] },
    });
    expect(finished.payload["error"]).toBeUndefined();
    expect(finished.payload["output"]).toContain('"status": "done"');
    expect(finished.payload["durationMs"]).toEqual(expect.any(Number));
    expect(service.messages(channelId)).toHaveLength(1);
  });

  test("input the schema rejects is recorded as a failed call; a foreign session records nothing", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    await expect(service.runTool("s1", "Direct", {}, never)).rejects.toThrow(
      ToolInputError,
    );
    const calls = (await logged()).filter(
      (e) => ChannelToolStarted.is(e) || ChannelToolFinished.is(e),
    );
    expect(calls.map((e) => e.type)).toEqual([
      "stelis.ChannelToolStarted",
      "stelis.ChannelToolFinished",
    ]);
    expect(calls.find((e) => ChannelToolFinished.is(e))!.payload.error).toMatch(
      /Direct/,
    );
    await expect(
      service.runTool("other", "Direct", { action: "read" }, never),
    ).rejects.toThrow(NotABotSession);
    expect(
      (await logged()).filter(
        (e) => ChannelToolStarted.is(e) || ChannelToolFinished.is(e),
      ),
    ).toHaveLength(2);
  });

  test("say resolves before the handler runs; the reply lands once the router delivers it", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const gate = Promise.withResolvers<void>();
    const handle = chatMessageHandler.handler;
    const reply = vi
      .spyOn(chatMessageHandler, "handler")
      .mockImplementationOnce(async (...args) => {
        await gate.promise;
        return handle(...args);
      });
    try {
      await service.reply("s1", "answer");
      expect(service.messages(channelId)).toEqual([]);
      gate.resolve();
      await until(
        () => service.messages(channelId, undefined, "helper").length === 1,
        "reply delivery",
      );
      expect(reply).toHaveBeenCalledTimes(1);
    } finally {
      gate.resolve();
      reply.mockRestore();
    }
  });

  test("a reply for a session of another chat is rejected in the log and adds no message", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const [command] = await log.append(
      SendBotReply.create({
        channelId,
        runId: "foreign",
        content: "misdirected",
      }),
      { origin: "test", runId: "foreign", correlationId: channelId },
    );
    expect(await router.awaitCommand(command!, never)).toMatchObject({
      status: "rejected",
    });
    const rejected = (await logged()).find(
      (e) => CommandRejected.is(e) && e.causationId === command!.id,
    );
    expect(rejected).toBeDefined();
    expect(service.messages(channelId)).toEqual([]);
  });

  test("say still reports a failure to save the command", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const append = vi
      .spyOn(log, "append")
      .mockRejectedValueOnce(new Error("store unavailable"));
    try {
      await expect(service.reply("s1", "answer")).rejects.toThrow(
        "store unavailable",
      );
      expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    } finally {
      append.mockRestore();
    }
  });

  test("done ends a silent session, then appends one notice after the delay", async () => {
    const { channelId } = await service.open("helper");
    await startSession(channelId, "s1");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    expect(await service.done("s1")).toEqual({ done: true });
    expect(sessions.finished).toEqual(["s1"]);
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([]);
    await until(
      () => service.messages(channelId, undefined, "helper").length === 1,
      "notice delivery",
    );
    expect((await logged()).filter((e) => SendBotReply.is(e))).toEqual([
      expect.objectContaining({
        payload: {
          channelId,
          runId: "s1",
          content: "Session finished",
          notice: "session-finished",
        },
      }),
    ]);
    expect(service.messages(channelId, undefined, "helper")[0]).toMatchObject({
      notice: "session-finished",
      runId: "s1",
    });
    expect(await service.done("s1")).toEqual({ done: false });
    await expect(service.done("not-a-session")).rejects.toThrow(NotABotSession);
  });

  test.each(["answer", "Still working..."])(
    "done adds no notice after a reply: %s",
    async (content) => {
      const { channelId } = await service.open("helper");
      sessions.run({ runId: "s1", channelId, bot: "helper" });
      await service.reply("s1", content);
      await until(
        () => service.messages(channelId, undefined, "helper").length === 1,
        "reply delivery",
      );
      expect(await service.done("s1")).toEqual({ done: true });
      await pastNoticeDelay();
      expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(
        1,
      );
      expect(sessions.finished).toEqual(["s1"]);
    },
  );

  test("a reply still in its handler when the session ends gets no notice", async () => {
    const { channelId } = await service.open("helper");
    await startSession(channelId, "s1");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const gate = Promise.withResolvers<void>();
    const handle = chatMessageHandler.handler;
    const reply = vi
      .spyOn(chatMessageHandler, "handler")
      .mockImplementationOnce(async (...args) => {
        await gate.promise;
        return handle(...args);
      });
    try {
      await service.reply("s1", "answer");
      expect(await service.done("s1")).toEqual({ done: true });
      expect(service.messages(channelId)).toEqual([]);
      gate.resolve();
      await pastNoticeDelay();
      expect(service.messages(channelId).map((m) => m.content)).toEqual([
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
      const { channelId } = await service.open("helper");
      await startSession(channelId, "s1");
      sessions.run({ runId: "s1", channelId, bot: "helper" });
      await log.append(
        ChannelMessageSent.create({
          authorId: "helper",
          channelId,
          messageId: "earlier",
          content: "Finished work",
          mentions: [],
        }),
        { origin: "bot:helper", runId: replySession },
      );
      await service.receive(channelId, "thanks");
      expect(await service.done("s1")).toEqual({ done: true });
      await pastNoticeDelay();
      await until(
        () =>
          service.messages(channelId, undefined, "helper").length ===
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
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    expect(await service.done("s1")).toEqual({ done: true });
    const append = vi
      .spyOn(log, "append")
      .mockRejectedValueOnce(new Error("store unavailable"));
    try {
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'Bot session "s1" could not post its notice: store unavailable',
        ),
      );
      expect(service.messages(channelId)).toEqual([]);
    } finally {
      append.mockRestore();
    }
  });

  test("repeated deferred dones post one notice", async () => {
    const { channelId } = await service.open("helper");
    await startSession(channelId, "s1");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const deferDone = vi.fn();
    await service.done("s1", deferDone);
    await service.done("s1", deferDone);
    await until(
      () => service.messages(channelId, undefined, "helper").length === 1,
      "notice delivery",
    );
    await service.done("s1", deferDone);
    await pastNoticeDelay();
    expect((await logged()).filter((e) => SendBotReply.is(e))).toHaveLength(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual(["s1"]);
  });

  test("done from an older session does not end its replacement", async () => {
    const { channelId } = await service.open("helper");
    await startSession(channelId, "old");
    sessions.run({ runId: "new", channelId, bot: "helper" });
    expect(await service.done("old")).toEqual({ done: false });
    expect(sessions.running?.runId).toBe("new");
    expect(service.messages(channelId)).toEqual([]);
  });

  test("defers done until the response finishes and never ends a replacement session", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    const deferDone = vi.fn();
    expect(await service.done("s1", deferDone)).toEqual({ done: true });
    expect(sessions.finished).toEqual([]);
    expect(deferDone).toHaveBeenCalledTimes(1);
    deferDone.mock.calls[0]![0]();
    expect(sessions.finished).toEqual(["s1"]);

    sessions.run({ runId: "s2", channelId, bot: "helper" });
    await service.done("s2", deferDone);
    sessions.run({ runId: "s3", channelId, bot: "helper" });
    deferDone.mock.calls[1]![0]();
    expect(sessions.finished).toEqual(["s1"]);
    expect(sessions.running?.runId).toBe("s3");
  });

  test("a finished session of the chat may still say, known from the run board", async () => {
    const { channelId } = await service.open("helper");
    await startSession(channelId, "old");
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
    await service.reply("old", "late");
    await until(
      () => service.messages(channelId).length === 1,
      "late reply delivery",
    );
  });

  test("wait resolves on the next message from one side, on a status change, or pending", async () => {
    const { channelId } = await service.open("helper");
    const pending = service.wait(channelId, {
      authorId: "helper",
      timeoutMs: 20,
    });
    expect(await pending).toEqual({ pending: true });

    const waiting = service.wait(channelId, {
      authorId: "helper",
      timeoutMs: 5_000,
    });
    const { messageId: userMessage } = await service.receive(
      channelId,
      "ignored by a wait for the bot",
    );
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: userMessage,
    });
    await service.reply("s1", "reply");
    const received = await waiting;
    expect(received).toMatchObject({ message: { content: "reply" } });
    if (!("message" in received)) {
      throw new Error("Expected the delivered reply");
    }
    const { messageId } = received.message;

    expect(
      await service.wait(channelId, {
        after: messageId,
        authorId: "helper",
        status: "idle",
        timeoutMs: 20,
      }),
    ).toEqual({
      status: "running",
      running: "s1",
    });
    const statusChange = service.wait(channelId, {
      after: messageId,
      authorId: "helper",
      status: "running",
      timeoutMs: 5_000,
    });
    sessions.stopSession(channelId);
    expect(await statusChange).toEqual({ status: "idle", running: undefined });
  });

  test("activity is part of the summary for the running session only", async () => {
    const { channelId } = await service.open("helper");
    expect(() => service.activity("s1", "Bash: npm test")).toThrow(
      NotABotSession,
    );
    expect(service.get(channelId)).not.toHaveProperty("activity");
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: "m0",
    });
    expect(service.activity("s1", "Bash: npm test")).toEqual({
      shown: true,
    });
    expect(service.get(channelId)).toMatchObject({
      running: "s1",
      activity: "Bash: npm test",
    });
    expect(service.activity("s1", undefined)).toEqual({ shown: true });
    expect(service.get(channelId)).not.toHaveProperty("activity");
  });

  test("stop kills the running session and says whether there was one", async () => {
    const { channelId } = await service.open("helper");
    expect(service.stopChannel(channelId)).toEqual({ stopped: false });
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: "m0",
    });
    expect(service.stopChannel(channelId)).toEqual({ stopped: true });
    expect(sessions.stopped).toEqual([channelId, channelId]);
  });

  test("runTool sends the command under the session's lineage and returns its outcome", async () => {
    const { channelId } = await service.open("helper");
    const { messageId } = await service.receive(channelId, "rebase please");
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: messageId,
    });

    const started = await service.runTool(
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
    expect(sent.correlationId).toBe(channelId);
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
      const { channelId } = await service.open("helper");
      const { messageId } = await service.receive(channelId, "save please");
      sessions.run({
        runId: "s1",
        channelId,
        bot: "helper",
        lastMessageId: messageId,
      });
      const outcome = await service.runTool(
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
        correlationId: channelId,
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
      const { channelId } = await service.open("helper");
      sessions.run({ runId: "s1", channelId, bot: "helper" });
      const outcome = await service.runTool("s1", "Direct", { action }, never);
      expect(outcome).toMatchObject({ status, reason });
      expect(outcome).not.toHaveProperty("result");
      if (!("caused" in outcome)) {
        throw new Error("Expected command outcome");
      }
      expect(outcome.caused.map((e) => e.type)).toEqual(caused);
    },
  );

  test("a slow command tool waits for its handler however long it takes", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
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
        .runTool("s1", "Direct", { action: "read" }, never)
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
    const { channelId } = await service.open("helper");
    sessions.run({ runId: "s1", channelId, bot: "helper" });
    await expect(service.runTool("s1", "Direct", {}, never)).rejects.toThrow(
      ToolInputError,
    );
    await expect(
      service.runTool("other", "Direct", { action: "read" }, never),
    ).rejects.toThrow(NotABotSession);
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });

  test("runTool refuses a tool the bot lacks and input the schema rejects, with the issues", async () => {
    const { channelId } = await service.open("helper");
    sessions.run({
      runId: "s1",
      channelId,
      bot: "helper",
      lastMessageId: "m0",
    });
    await expect(
      service.runTool("s1", "deployFlow", {}, never),
    ).rejects.toThrow(UnknownTool);
    const rejected = service.runTool("s1", "Rebase", { branch: 7 }, never);
    await expect(rejected).rejects.toThrow(ToolInputError);
    await expect(rejected).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["branch"] })],
    });
    expect((await logged()).filter((e) => e.kind === "command")).toEqual([]);
  });
});

describe("ChatService in a process that hosts no bots", () => {
  let log: EventLog;
  let board: ChannelBoard;
  let runBoard: RunBoard;
  let attachments: MemoryAttachmentStore;
  let service: ChatService;

  beforeEach(async () => {
    log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(stelisEvents),
      commands: buildCommandRegistry(stelisCommands),
    });
    board = new ChannelBoard({ log });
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
    const { channelId } = await service.open("helper");
    expect(service.get(channelId)).toMatchObject({ status: "idle", queued: 0 });

    const waited = service.wait(channelId, {
      status: "idle",
      timeoutMs: 5_000,
    });
    await log.append(
      RunStarted.create({
        runId: "s1",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId },
      }),
      { origin: "test", runId: "s1" },
    );
    expect(await waited).toEqual({ status: "running", running: "s1" });
    expect(service.list("helper")).toEqual([
      expect.objectContaining({ channelId, status: "running", running: "s1" }),
    ]);

    await log.append(RunSucceeded.create({ runId: "s1", data: {} }), {
      origin: "test",
      runId: "s1",
    });
    await vi.waitFor(() => expect(service.get(channelId).status).toBe("idle"));
  });

  test("refuses what needs a session host", async () => {
    const { channelId } = await service.open("helper");

    await expect(service.receive(channelId, "hi")).rejects.toThrow(
      BotsHostedElsewhere,
    );
    expect(() => service.stopChannel(channelId)).toThrow(BotsHostedElsewhere);
    await expect(service.start()).rejects.toThrow(BotsHostedElsewhere);
    expect(service.messages(channelId)).toEqual([]);
  });
});

describe("ChatService in a channel with several bots", () => {
  let log: EventLog;
  let board: ChannelBoard;
  let runBoard: RunBoard;
  let router: ReactionRouter;
  let sessions: FakeSessions;
  let service: ChatService;

  const issues = defineChannel({
    id: "issues",
    name: "Issues",
    bots: [
      {
        bot: "project-manager",
        notify: "all",
        instructions: "Threads are issues.",
      },
      { bot: "issue-router", notify: "mentions" },
    ],
  });
  const bot = (id: string) => defineBot({ id, name: id, newSession: "true" });

  beforeEach(async () => {
    log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(stelisEvents),
      commands: buildCommandRegistry(stelisCommands),
    });
    board = new ChannelBoard({ log });
    await board.start();
    runBoard = new RunBoard({ log });
    await runBoard.start();
    router = new ReactionRouter({
      log,
      handlers: [sendBotReplyHandler],
      host: {
        get chats() {
          return service;
        },
      },
      executor: {
        run: () => Promise.reject(new Error("no steps here")),
        kill: () => Promise.resolve(),
      },
    });
    await router.start();
    sessions = new FakeSessions();
    service = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots: [bot("project-manager"), bot("issue-router"), bot("outsider")],
      channels: [issues],
      sessions,
      runBoard,
      router,
    });
    await service.start();
  });

  afterEach(async () => {
    service.stop();
    await router.stop();
    runBoard.stop();
    board.stop();
  });

  const notified = () =>
    sessions.handed.map(({ bot, message }) => [bot, message.content]);

  async function settle(count: number) {
    await vi.waitFor(() => expect(sessions.handed).toHaveLength(count));
    await tick();
  }

  async function session(runId: string, botId: string, threadId?: string) {
    await log.append(
      RunStarted.create({
        runId,
        runType: BOT_SESSION_RUN_TYPE,
        tags: {
          bot: botId,
          channelId: "issues",
          ...(threadId === undefined ? {} : { threadId }),
          sessionId: runId,
        },
      }),
      { origin: "test", runId },
    );
    await vi.waitFor(() => expect(runBoard.get(runId)).toBeDefined());
  }

  test("opens the configured channel once without its instructions, and again only when its bots change", async () => {
    const opened = async () => {
      const out: Envelope[] = [];
      for await (const e of log.read({ types: [ChannelOpened.name] })) {
        out.push(e);
      }
      return out;
    };
    expect((await opened()).map((e) => e.payload)).toEqual([
      {
        channelId: "issues",
        name: "Issues",
        bots: [
          { bot: "project-manager", notify: "all" },
          { bot: "issue-router", notify: "mentions" },
        ],
      },
    ]);
    service.stop();
    await service.start();
    expect(await opened()).toHaveLength(1);

    service.stop();
    const changed = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots: [bot("project-manager")],
      channels: [
        defineChannel({
          id: "issues",
          name: "Issues",
          bots: [{ bot: "project-manager", notify: "all" }],
        }),
      ],
      sessions,
      runBoard,
    });
    await changed.start();
    changed.stop();
    expect(await opened()).toHaveLength(2);
    await vi.waitFor(() =>
      expect(board.get("issues")?.bots).toEqual([
        { bot: "project-manager", notify: "all" },
      ]),
    );
  });

  test("opens the configured channel again with its workflows when they change", async () => {
    const opened = async () => {
      const out: unknown[] = [];
      for await (const e of log.read({ types: [ChannelOpened.name] })) {
        out.push((e.payload as { workflows?: unknown }).workflows);
      }
      return out;
    };
    const listing = () =>
      new ChatService({
        attachments: new MemoryAttachmentStore(),
        log,
        board,
        bots: [bot("project-manager"), bot("issue-router")],
        channels: [
          {
            ...issues,
            workflows: [
              defineWorkflow({
                id: "triage",
                info: { name: "Triage", note: undefined },
                stages: [
                  {
                    name: "Route",
                    bot: bot("issue-router"),
                    message: "route it",
                  },
                  defineWorkflow({
                    id: "plan",
                    stages: [
                      {
                        name: "Plan",
                        bot: bot("project-manager"),
                        message: "plan it",
                      },
                    ],
                  }),
                ],
              }),
            ],
          },
        ],
        sessions,
        runBoard,
      });
    const plan = {
      id: "plan",
      stages: [{ workflow: "plan", stage: "Plan", bot: "project-manager" }],
      nested: [],
    };
    const described = [
      {
        id: "triage",
        info: { name: "Triage" },
        stages: [
          { workflow: "triage", stage: "Route", bot: "issue-router" },
          ...plan.stages,
        ],
        nested: [plan],
      },
    ];
    service.stop();

    for (const each of [listing(), listing()]) {
      await each.start();
      each.stop();
    }
    expect(await opened()).toEqual([undefined, described]);
    await vi.waitFor(() =>
      expect(board.get("issues")?.workflows).toEqual(described),
    );

    await service.start();
    expect(await opened()).toEqual([undefined, described, undefined]);
  });

  test("a message for a bot goes to its direct message, not a channel it is subscribed to, and notifies it", async () => {
    const first = await service.receiveForBot("issue-router", "route this");
    const second = await service.receiveForBot("issue-router", "and this");
    await settle(2);
    expect(first.channelId).not.toBe("issues");
    expect(second.channelId).toBe(first.channelId);
    expect(board.get(first.channelId)).toMatchObject({
      direct: true,
      bots: [{ bot: "issue-router", notify: "all" }],
    });
    expect(notified()).toEqual([
      ["issue-router", "route this"],
      ["issue-router", "and this"],
    ]);
  });

  test("a user message notifies the bots on all and the bots it mentions", async () => {
    await service.receive("issues", "plain");
    await service.receive("issues", "over to @issue-router and @outsider");
    await settle(3);
    expect(notified()).toEqual([
      ["project-manager", "plain"],
      ["project-manager", "over to @issue-router and @outsider"],
      ["issue-router", "over to @issue-router and @outsider"],
    ]);
    expect(
      board.message(sessions.handed[1]!.message.messageId)?.mentions,
    ).toEqual(["issue-router"]);
  });

  test("system and bot messages notify only the bots they mention, never their author", async () => {
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    await service.postSystem("issues", "Lint failed", {
      threadId: root,
      mentions: ["issue-router"],
    });
    await service.post("project-manager", "noted");
    await service.post(
      "project-manager",
      "@project-manager @issue-router please look",
      { channelId: "issues" },
    );
    await settle(2);
    expect(notified()).toEqual([
      ["issue-router", "Lint failed"],
      ["issue-router", "@project-manager @issue-router please look"],
    ]);
    expect(sessions.handed[0]!.message.threadId).toBe(root);
  });

  test("sendMessage posts to a channel or a thread the bot is subscribed to, and mentions notify", async () => {
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    await session("r1", "issue-router", root);
    await service.sendMessage("r1", root, "Sent it to @project-manager");
    await service.sendMessage("r1", "issues", "at the top");
    await vi.waitFor(() =>
      expect(
        service.messages("issues", undefined, "issue-router"),
      ).toHaveLength(1),
    );
    expect(
      service
        .messages("issues", undefined, "issue-router", root)
        .map(({ content, mentions }) => [content, mentions]),
    ).toEqual([["Sent it to @project-manager", ["project-manager"]]]);
    await settle(1);
    expect(notified()).toEqual([
      ["project-manager", "Sent it to @project-manager"],
    ]);

    await expect(service.sendMessage("r1", "nowhere", "x")).rejects.toThrow(
      UnknownMessage,
    );
    const { channelId: own } = await service.open("outsider");
    await expect(service.sendMessage("r1", own, "x")).rejects.toThrow(
      NotSubscribed,
    );
  });

  test("a message sent as done is recorded and read with done: true, and one sent without it has no done", async () => {
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    await session("r1", "issue-router", root);
    await service.sendMessage("r1", root, "Which branch?");
    await service.reply("r1", "Routed it.", true);
    await vi.waitFor(() =>
      expect(
        service.messages("issues", undefined, "issue-router", root),
      ).toHaveLength(2),
    );

    const sent: unknown[] = [];
    for await (const e of log.read({ types: [ChannelMessageSent.name] })) {
      sent.push(e.payload);
    }
    expect(sent).toEqual([
      expect.not.objectContaining({ done: expect.anything() }),
      expect.objectContaining({ content: "Routed it.", done: true }),
    ]);
    const [asked, finished] = service
      .getMessages("r1", "issues", {
        threadId: root,
        size: 10,
      })
      .slice(1);
    expect(asked).toMatchObject({ content: "Which branch?" });
    expect(asked).not.toHaveProperty("done");
    expect(finished).toMatchObject({ content: "Routed it.", done: true });
    expect(service.getMessage("r1", finished!.messageId).done).toBe(true);
  });

  test("getMessage and getMessages read only channels the bot is subscribed to", async () => {
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    for (const content of ["one", "two", "three"]) {
      await service.receive("issues", content, { threadId: root });
    }
    await service.receive("issues", "top");
    await session("r1", "issue-router");

    expect(service.getMessage("r1", root).content).toBe("Issue #12");
    const thread = service.getMessages("r1", "issues", {
      threadId: root,
      size: 10,
    });
    expect(thread.map((m) => m.content)).toEqual([
      "Issue #12",
      "one",
      "two",
      "three",
    ]);
    expect(
      service
        .getMessages("r1", "issues", {
          threadId: root,
          before: thread[3]!.messageId,
          size: 2,
        })
        .map((m) => m.content),
    ).toEqual(["one", "two"]);
    expect(
      service.getMessages("r1", "issues", { size: 10 }).map((m) => m.content),
    ).toEqual(["Issue #12", "top"]);

    const { channelId: own } = await service.open("outsider");
    expect(() => service.getMessages("r1", own, { size: 10 })).toThrow(
      NotSubscribed,
    );
  });

  test("a reset removes every bot's session in the conversation; without one there is nothing to reset", async () => {
    const emit: Emit = async (pending, options) =>
      (await log.append(pending, { origin: "test", ...options }))[0]!;
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    expect(await service.resetSession("issues", root, emit)).toEqual({
      reset: false,
    });
    await session("p1", "project-manager", root);
    await session("r1", "issue-router", root);
    await session("p2", "project-manager");

    expect(await service.resetSession("issues", root, emit)).toEqual({
      reset: true,
    });
    expect(board.session("project-manager", "issues", root)).toBeUndefined();
    expect(board.session("issue-router", "issues", root)).toBeUndefined();
    expect(board.session("project-manager", "issues")).toBeDefined();
  });

  test("a thread's directory is recorded for its root and refused for anything else", async () => {
    const emit: Emit = async (pending, options) =>
      (await log.append(pending, { origin: "test", ...options }))[0]!;
    const { messageId: root } = await service.postSystem("issues", "Issue #12");
    const { messageId: reply } = await service.receive("issues", "hi", {
      threadId: root,
    });
    await session("p1", "project-manager", root);

    await service.setThreadDirectory("issues", root, "/work/12", emit);
    expect(board.get("issues")?.directories).toEqual({ [root]: "/work/12" });
    expect(board.session("project-manager", "issues", root)).toBeUndefined();
    await expect(
      service.setThreadDirectory("issues", reply, "/x", emit),
    ).rejects.toThrow(UnknownMessage);
  });
});
