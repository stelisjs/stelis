import { describe, expect, test } from "vite-plus/test";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSessionReset,
  ChannelSystemMessagePosted,
  ChannelTopicSet,
  RunStarted,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { ChannelBoard } from "../services/channel-board.js";
import { foldChannel, type ChannelMap } from "../projections/channel-fold.js";
import {
  foldBotSessions,
  type BotSessionMap,
} from "../projections/bot-sessions.js";

const registry = buildEventRegistry(stelisEvents);

function freshLog(): EventLog {
  return new EventLog({ store: new MemoryStore(), registry });
}

const opened = ChannelOpened.create({
  channelId: "c1",
  name: "Issues",
  bots: [
    { bot: "helper", notify: "all" },
    { bot: "router", notify: "mentions" },
  ],
});

const botSession = (
  runId: string,
  sessionId: string,
  {
    channelId = "c1",
    lastMessageId = "m1",
    cwd,
  }: { channelId?: string; lastMessageId?: string; cwd?: string } = {},
) =>
  RunStarted.create({
    runId,
    runType: BOT_SESSION_RUN_TYPE,
    tags: {
      bot: "helper",
      channelId,
      sessionId,
      lastMessageId,
      command: "true",
      ...(cwd === undefined ? {} : { cwd }),
    },
  });

describe("foldChannel", () => {
  test("opens a channel and appends user, bot and system messages with their authors and mentions", async () => {
    const log = freshLog();
    const [open] = await log.append(opened, { origin: "test" });
    const [received] = await log.append(
      ChannelMessageReceived.create({
        channelId: "c1",
        messageId: "m1",
        content: "hi @router",
        mentions: ["router"],
      }),
      { origin: "test" },
    );
    const [sent] = await log.append(
      ChannelMessageSent.create({
        channelId: "c1",
        authorId: "helper",
        messageId: "m2",
        content: "hello",
        mentions: [],
      }),
      { origin: "test", runId: "run-1" },
    );
    const [posted] = await log.append(
      ChannelSystemMessagePosted.create({
        channelId: "c1",
        messageId: "m3",
        content: "Lint failed",
        mentions: ["router"],
      }),
      { origin: "test" },
    );

    let state: ChannelMap = new Map();
    for (const event of [open!, received!, sent!, posted!]) {
      state = foldChannel(state, event);
    }

    const channel = state.get("c1")!;
    expect(channel.name).toBe("Issues");
    expect(channel.bots).toEqual(opened.payload.bots);
    expect(channel.openedPosition).toBe(open!.position);
    expect(channel.messages).toEqual([
      {
        messageId: "m1",
        channelId: "c1",
        authorId: "user",
        mentions: ["router"],
        content: "hi @router",
        at: received!.timestamp.toISOString(),
      },
      {
        messageId: "m2",
        channelId: "c1",
        authorId: "helper",
        mentions: [],
        content: "hello",
        runId: "run-1",
        at: sent!.timestamp.toISOString(),
      },
      {
        messageId: "m3",
        channelId: "c1",
        authorId: "system",
        mentions: ["router"],
        content: "Lint failed",
        at: posted!.timestamp.toISOString(),
      },
    ]);
  });

  test("opening an open channel again sets its name and bots and keeps its messages", async () => {
    const log = freshLog();
    const events = await log.append(
      [
        opened,
        ChannelMessageReceived.create({
          channelId: "c1",
          messageId: "m1",
          content: "hi",
          mentions: [],
        }),
        ChannelOpened.create({
          channelId: "c1",
          name: "Renamed",
          bots: [{ bot: "helper", notify: "mentions" }],
        }),
      ],
      { origin: "test" },
    );
    const channel = events
      .reduce<ChannelMap>(
        (state, event) => foldChannel(state, event),
        new Map(),
      )
      .get("c1")!;
    expect(channel).toMatchObject({
      name: "Renamed",
      bots: [{ bot: "helper", notify: "mentions" }],
      openedPosition: events[0]!.position,
    });
    expect(channel.messages).toHaveLength(1);
  });

  test("a channel's topic is the one it was opened with until one is set", async () => {
    const log = freshLog();
    const events = await log.append(
      [
        ChannelOpened.create({
          channelId: "c1",
          name: "Bridge",
          bots: [],
          topic: "The bridge reopens.",
        }),
        ChannelOpened.create({ channelId: "c2", name: "Recipes", bots: [] }),
        ChannelTopicSet.create({
          channelId: "c1",
          topic: "The bridge closed again.",
        }),
      ],
      { origin: "test" },
    );
    const fold = (count: number) =>
      events
        .slice(0, count)
        .reduce<ChannelMap>(
          (state, event) => foldChannel(state, event),
          new Map(),
        );

    expect(fold(2).get("c1")!.topic).toEqual({
      text: "The bridge reopens.",
      position: events[0]!.position,
    });
    expect(fold(3).get("c1")!.topic).toEqual({
      text: "The bridge closed again.",
      position: events[2]!.position,
    });
    expect(fold(3).get("c2")).not.toHaveProperty("topic");
  });

  test("a user's reply keeps the message it replies to", async () => {
    const log = freshLog();
    const events = await log.append(
      [
        opened,
        ChannelMessageReceived.create({
          channelId: "c1",
          messageId: "m1",
          content: "first",
          mentions: [],
        }),
        ChannelMessageReceived.create({
          channelId: "c1",
          messageId: "m2",
          replyTo: "m1",
          content: "about that",
          mentions: [],
        }),
      ],
      { origin: "test" },
    );
    const channel = events
      .reduce<ChannelMap>(
        (state, event) => foldChannel(state, event),
        new Map(),
      )
      .get("c1")!;
    expect(channel.messages.map(({ replyTo }) => replyTo)).toEqual([
      undefined,
      "m1",
    ]);
  });

  test("ignores a message for an unknown channel with a warning", async () => {
    const log = freshLog();
    const [stray] = await log.append(
      ChannelMessageSent.create({
        channelId: "nope",
        authorId: "helper",
        messageId: "m1",
        content: "x",
        mentions: [],
      }),
      { origin: "test" },
    );
    const warnings: string[] = [];
    const state: ChannelMap = new Map();
    expect(foldChannel(state, stray!, (m) => warnings.push(m))).toBe(state);
    expect(warnings).toEqual([
      'Ignoring stelis.ChannelMessageSent for unknown channel "nope".',
    ]);
  });
});

describe("foldBotSessions", () => {
  async function fold(events: Parameters<EventLog["append"]>[0]) {
    const appended = await freshLog().append(events, { origin: "test" });
    return appended.reduce<BotSessionMap>(
      (state, event) => foldBotSessions(state, event),
      new Map(),
    );
  }

  test("counts the turns of one session per bot and channel, and restarts the count on a new session", async () => {
    const state = await fold([
      botSession("run-1", "run-1"),
      botSession("run-2", "run-1", { lastMessageId: "m4" }),
      botSession("run-3", "run-3", { channelId: "c2" }),
      botSession("run-4", "run-4", { channelId: "c2", lastMessageId: "m9" }),
    ]);
    expect(state.get("c1")?.get("helper")).toEqual({
      sessionId: "run-1",
      turns: 2,
      lastSeenMessageId: "m4",
    });
    expect(state.get("c2")?.get("helper")).toEqual({
      sessionId: "run-4",
      turns: 1,
      lastSeenMessageId: "m9",
    });
  });

  test("a reset clears the channel it names", async () => {
    const state = await fold([
      botSession("run-1", "run-1"),
      botSession("run-2", "run-2", { channelId: "c2" }),
      ChannelSessionReset.create({ channelId: "c1" }),
    ]);
    expect([...state.keys()]).toEqual(["c2"]);
  });

  test("keeps the directory a bot's session ran in", async () => {
    const state = await fold([botSession("run-1", "run-1", { cwd: "/work" })]);
    expect(state.get("c1")?.get("helper")).toEqual({
      sessionId: "run-1",
      turns: 1,
      lastSeenMessageId: "m1",
      cwd: "/work",
    });
  });

  test("keeps the position of the topic a bot's session was told", async () => {
    const state = await fold([
      RunStarted.create({
        runId: "run-1",
        runType: BOT_SESSION_RUN_TYPE,
        tags: {
          bot: "helper",
          channelId: "c1",
          sessionId: "run-1",
          topicPosition: 4,
          command: "true",
        },
      }),
    ]);
    expect(state.get("c1")?.get("helper")).toEqual({
      sessionId: "run-1",
      turns: 1,
      topicPosition: 4,
    });
  });

  test("ignores runs of other types and bot sessions without a session id", async () => {
    const state = await fold([
      RunStarted.create({
        runId: "step",
        runType: "stelis.step",
        tags: { bot: "helper", channelId: "c1", sessionId: "x" },
      }),
      RunStarted.create({
        runId: "unprepared",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "helper", channelId: "c1", command: "" },
      }),
    ]);
    expect(state.size).toBe(0);
  });
});

describe("ChannelBoard", () => {
  test("replays history, follows the live tail, and tells listeners about live events only", async () => {
    const log = freshLog();
    await log.append(opened, { origin: "test" });
    await log.append(
      ChannelMessageReceived.create({
        channelId: "c1",
        messageId: "m1",
        content: "old",
        mentions: [],
      }),
      { origin: "test" },
    );
    await log.append(botSession("run-1", "run-1"), { origin: "test" });

    const board = new ChannelBoard({ log });
    const seen: string[] = [];
    board.onEvent((event) => seen.push(event.type));
    await board.start();
    expect(seen).toEqual([]);
    expect(board.session("helper", "c1")).toEqual({
      sessionId: "run-1",
      turns: 1,
      lastSeenMessageId: "m1",
    });

    const [live] = await log.append(
      ChannelMessageSent.create({
        channelId: "c1",
        authorId: "helper",
        messageId: "m2",
        content: "new",
        mentions: [],
      }),
      { origin: "test" },
    );
    await tick();
    await tick();
    expect(seen).toEqual(["stelis.ChannelMessageSent"]);
    expect(board.eventIdOf("m2")).toBe(live!.id);
    expect(board.message("m2")?.content).toBe("new");
    expect(board.messagesAfter("c1").map((m) => m.messageId)).toEqual([
      "m1",
      "m2",
    ]);
    expect(
      board.messagesAfter("c1", { after: "m1" }).map((m) => m.messageId),
    ).toEqual(["m2"]);
    expect(
      board.messagesAfter("c1", { after: "m1", authorId: "user" }),
    ).toEqual([]);
    expect(board.forBot("router").map((c) => c.channelId)).toEqual(["c1"]);
    expect(board.forBot("other")).toEqual([]);
    board.stop();
  });
});
