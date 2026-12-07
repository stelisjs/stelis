import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { buildCommandRegistry } from "../../eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  DirectoryAsked,
  RunStarted,
  stelisEvents,
  ThreadDirectorySet,
} from "../../system/events/stelis-events.js";
import { stelisCommands } from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { RunBoard } from "../../runs/services/run-board.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import {
  defineBot,
  SYSTEM_AUTHOR,
  type ChannelMessage,
} from "../definitions/bot.js";
import { ChannelBoard } from "../services/channel-board.js";
import { ChatService, type ChatSessions } from "../services/chat-service.js";
import { DirectoryRefused } from "../errors/bot-errors.js";

class RecordingSessions implements ChatSessions {
  readonly handed: { bot: string; messages: string[] }[] = [];

  received(bot: string, message: ChannelMessage, ...more: ChannelMessage[]) {
    this.handed.push({
      bot,
      messages: [message, ...more].map(({ content }) => content),
    });
  }
  stopSession() {
    return false;
  }
  done() {
    return false;
  }
  status() {
    return { queued: 0 };
  }
  activity() {
    return false;
  }
  session() {
    return undefined;
  }
  onChange() {
    return () => {};
  }
}

const scout = defineBot({
  id: "scout",
  name: "Scout",
  newSession: "true",
  agent: "claude",
});
const critic = defineBot({
  id: "critic",
  name: "Critic",
  newSession: "true",
  agent: "claude",
});
const helper = defineBot({ id: "helper", name: "Helper", newSession: "true" });

async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) {
      return;
    }
    await tick();
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

describe("a conversation's directory", () => {
  let log: EventLog;
  let board: ChannelBoard;
  let runBoard: RunBoard;
  let sessions: RecordingSessions;
  let service: ChatService;
  let folders: string[];

  const emit: Emit = async (pending, options) =>
    (await log.append(pending, { origin: "test", ...options }))[0]!;

  async function boot(): Promise<void> {
    board = new ChannelBoard({ log });
    await board.start();
    runBoard = new RunBoard({ log });
    await runBoard.start();
    sessions = new RecordingSessions();
    service = new ChatService({
      attachments: new MemoryAttachmentStore(),
      log,
      board,
      bots: [scout, critic, helper],
      sessions,
      runBoard,
      agents: { claude: {} },
      directoryExists: (path) => folders.includes(path),
    });
    await service.start();
  }

  function shutdown(): void {
    service.stop();
    runBoard.stop();
    board.stop();
  }

  beforeEach(async () => {
    log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(stelisEvents),
      commands: buildCommandRegistry(stelisCommands),
    });
    folders = ["/work", "/thread"];
    await boot();
  });

  afterEach(() => {
    shutdown();
  });

  const asks = (channelId: string) =>
    board
      .get(channelId)!
      .messages.filter(
        (message) =>
          message.authorId === SYSTEM_AUTHOR &&
          DirectoryAsked.safeParse(message.data).success,
      );

  async function channel(
    bots: { bot: string; notify: "all" | "mentions" }[],
  ): Promise<string> {
    return (await service.createChannel("research", bots, emit)).channelId;
  }

  test("a bot whose agent has no directory waits in a conversation without one; the chat asks once and the answer hands it every waiting message together", async () => {
    const { channelId } = await service.open("scout");
    await service.receive(channelId, "find this week's write-ups");
    await until(() => asks(channelId).length === 1, "the chat to ask");
    await service.receive(channelId, "and post the best one");
    await tick();

    expect(sessions.handed).toEqual([]);
    expect(asks(channelId)).toMatchObject([
      {
        content: "Which folder does Scout work in?",
        mentions: [],
        data: { ask: "directory", bots: ["scout"] },
      },
    ]);

    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 1, "the waiting messages");
    expect(sessions.handed).toEqual([
      {
        bot: "scout",
        messages: ["find this week's write-ups", "and post the best one"],
      },
    ]);
    expect(board.get(channelId)?.directory).toBe("/work");

    await service.receive(channelId, "thanks");
    await until(() => sessions.handed.length === 2, "the next message");
    expect(asks(channelId)).toHaveLength(1);
  });

  test("a thread works in its conversation's directory, or asks in the thread, and the channel's answer reaches the thread too", async () => {
    const { channelId } = await service.open("scout");
    const { messageId: post } = await service.post("scout", "A finding", {
      channelId,
    });
    await service.receive(channelId, "about this", { threadId: post });
    await until(() => asks(channelId).length === 1, "the thread to ask");
    expect(asks(channelId)[0]).toMatchObject({ threadId: post });
    expect(sessions.handed).toEqual([]);

    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 1, "the thread's message");
    expect(sessions.handed).toEqual([
      { bot: "scout", messages: ["about this"] },
    ]);

    const { messageId: later } = await service.post("scout", "Another", {
      channelId,
    });
    await service.receive(channelId, "and this", { threadId: later });
    await until(() => sessions.handed.length === 2, "the next thread");
    expect(asks(channelId)).toHaveLength(1);
  });

  test("a thread's own directory answers only that thread", async () => {
    const { channelId } = await service.open("scout");
    await service.receive(channelId, "top level");
    const { messageId: root } = await service.post("scout", "A finding", {
      channelId,
    });
    await service.receive(channelId, "in the thread", { threadId: root });
    await until(() => asks(channelId).length === 2, "both to ask");

    await service.setThreadDirectory(channelId, root, "/thread", emit);
    await until(() => sessions.handed.length === 1, "the thread's message");
    await tick();
    expect(sessions.handed).toEqual([
      { bot: "scout", messages: ["in the thread"] },
    ]);
  });

  test("in a channel, a bot with a directory or no agent answers at once, and one ask names every bot that waits", async () => {
    const channelId = await channel([
      { bot: "scout", notify: "all" },
      { bot: "critic", notify: "all" },
      { bot: "helper", notify: "all" },
    ]);
    await service.receive(channelId, "what changed?");
    await until(() => asks(channelId).length === 1, "the chat to ask");

    expect(sessions.handed).toEqual([
      { bot: "helper", messages: ["what changed?"] },
    ]);
    expect(asks(channelId)[0]).toMatchObject({
      content: "Which folder do Scout and Critic work in?",
      data: { ask: "directory", bots: ["scout", "critic"] },
    });

    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 3, "both waiting bots");
    expect(sessions.handed.slice(1)).toEqual([
      { bot: "scout", messages: ["what changed?"] },
      { bot: "critic", messages: ["what changed?"] },
    ]);
  });

  test("a bot mentioned later in a channel that already asked waits without a second ask", async () => {
    const channelId = await channel([
      { bot: "scout", notify: "all" },
      { bot: "critic", notify: "mentions" },
    ]);
    await service.receive(channelId, "what changed?");
    await until(() => asks(channelId).length === 1, "the chat to ask");
    await service.receive(channelId, "@critic what do you think?");
    await tick();
    expect(asks(channelId)).toHaveLength(1);

    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 2, "both waiting bots");
    expect(sessions.handed).toEqual([
      {
        bot: "scout",
        messages: ["what changed?", "@critic what do you think?"],
      },
      { bot: "critic", messages: ["@critic what do you think?"] },
    ]);
  });

  test("a directory that is not an absolute path or not a folder is refused and recorded nowhere", async () => {
    const { channelId } = await service.open("scout");

    await expect(
      service.setThreadDirectory(channelId, undefined, "notes", emit),
    ).rejects.toThrow(
      new DirectoryRefused(
        '"notes" is not an absolute path. Write the whole path of the folder, such as /Users/me/notes.',
      ),
    );
    await expect(
      service.setThreadDirectory(channelId, undefined, "/gone", emit),
    ).rejects.toThrow(new DirectoryRefused('There is no folder at "/gone".'));
    expect(board.get(channelId)?.directory).toBeUndefined();
  });

  test("after a restart, a conversation that asked still waits with the messages its bot has not answered, and one that has its directory asks nothing", async () => {
    const { channelId } = await service.open("scout");
    await service.receive(channelId, "first");
    await until(() => asks(channelId).length === 1, "the chat to ask");
    const { channelId: answered } = await service.open("critic");
    await service.setThreadDirectory(answered, undefined, "/work", emit);

    shutdown();
    await boot();
    expect(sessions.handed).toEqual([]);

    await service.receive(answered, "still here?");
    await until(() => sessions.handed.length === 1, "the answered chat");
    expect(sessions.handed).toEqual([
      { bot: "critic", messages: ["still here?"] },
    ]);
    expect(asks(answered)).toEqual([]);

    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 2, "the waiting message");
    expect(sessions.handed[1]).toEqual({ bot: "scout", messages: ["first"] });
  });

  test("after a restart, messages a session already saw are not handed again", async () => {
    const { channelId } = await service.open("scout");
    const { messageId: seen } = await service.receive(channelId, "seen");
    await log.append(
      RunStarted.create({
        runId: "s1",
        runType: BOT_SESSION_RUN_TYPE,
        tags: {
          bot: "scout",
          channelId,
          sessionId: "s1",
          lastMessageId: seen,
        },
      }),
      { origin: "test", runId: "s1" },
    );
    await until(() => asks(channelId).length === 1, "the chat to ask");
    await service.receive(channelId, "unseen");

    shutdown();
    await boot();
    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    await until(() => sessions.handed.length === 1, "the unseen message");
    expect(sessions.handed).toEqual([{ bot: "scout", messages: ["unseen"] }]);
  });

  test("the channel's directory is folded apart from its threads' and recorded without a thread id", async () => {
    const { channelId } = await service.open("scout");
    await service.setThreadDirectory(channelId, undefined, "/work", emit);
    const events: unknown[] = [];
    for await (const entry of log.read({ types: [ThreadDirectorySet.name] })) {
      events.push(entry.payload);
    }
    expect(events).toEqual([{ channelId, cwd: "/work" }]);
    expect(board.get(channelId)).toMatchObject({
      directory: "/work",
      directories: {},
    });
  });
});
