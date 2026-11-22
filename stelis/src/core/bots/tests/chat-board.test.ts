import { describe, expect, test } from "vite-plus/test";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { MemoryStore, tick } from "../../../testing/memory-store.js";
import { ChatBoard } from "../services/chat-board.js";
import { foldChat, type ChatMap } from "../projections/chat-fold.js";

const registry = buildEventRegistry(stelisEvents);

function freshLog(): EventLog {
  return new EventLog({ store: new MemoryStore(), registry });
}

describe("foldChat", () => {
  test("opens a chat and appends messages from both sides in log order", async () => {
    const log = freshLog();
    const [opened] = await log.append(
      ChatOpened.create({ chatId: "c1", bot: "helper" }),
      {
        origin: "bot:helper",
        correlationId: "c1",
      },
    );
    const [received] = await log.append(
      ChatMessageReceived.create({
        chatId: "c1",
        bot: "helper",
        messageId: "m1",
        content: "hi",
      }),
      { origin: "bot:helper" },
    );
    const [sent] = await log.append(
      ChatMessageSent.create({
        chatId: "c1",
        bot: "helper",
        messageId: "m2",
        content: "hello",
      }),
      { origin: "bot:helper" },
    );

    let state: ChatMap = new Map();
    for (const event of [opened!, received!, sent!]) {
      state = foldChat(state, event);
    }

    const chat = state.get("c1")!;
    expect(chat.bot).toBe("helper");
    expect(chat.openedPosition).toBe(opened!.position);
    expect(chat.messages).toEqual([
      {
        messageId: "m1",
        chatId: "c1",
        from: "user",
        content: "hi",
        at: received!.timestamp.toISOString(),
      },
      {
        messageId: "m2",
        chatId: "c1",
        from: "bot",
        content: "hello",
        at: sent!.timestamp.toISOString(),
      },
    ]);
  });

  test("ignores a message for an unknown chat with a warning, and passes other events through", async () => {
    const log = freshLog();
    const [stray] = await log.append(
      ChatMessageSent.create({
        chatId: "nope",
        bot: "helper",
        messageId: "m1",
        content: "x",
      }),
      { origin: "bot:helper" },
    );
    const warnings: string[] = [];
    const state: ChatMap = new Map();
    expect(foldChat(state, stray!, (m) => warnings.push(m))).toBe(state);
    expect(warnings).toEqual([
      'Ignoring stelis.ChatMessageSent for unknown chat "nope".',
    ]);
  });
});

describe("ChatBoard", () => {
  test("replays history, follows the live tail, and tells listeners about live events only", async () => {
    const log = freshLog();
    await log.append(
      ChatOpened.create({
        chatId: "c1",
        bot: "helper",
      }),
      { origin: "bot:helper" },
    );
    await log.append(
      ChatMessageReceived.create({
        chatId: "c1",
        bot: "helper",
        messageId: "m1",
        content: "old",
      }),
      { origin: "bot:helper" },
    );

    const board = new ChatBoard({ log });
    const seen: string[] = [];
    board.onEvent((event) => seen.push(event.type));
    await board.start();
    expect(seen).toEqual([]);

    const [live] = await log.append(
      ChatMessageSent.create({
        chatId: "c1",
        bot: "helper",
        messageId: "m2",
        content: "new",
      }),
      { origin: "bot:helper" },
    );
    await tick();
    await tick();
    expect(seen).toEqual(["stelis.ChatMessageSent"]);
    expect(board.eventIdOf("m2")).toBe(live!.id);
    expect(board.messagesAfter("c1").map((m) => m.messageId)).toEqual([
      "m1",
      "m2",
    ]);
    expect(
      board.messagesAfter("c1", { after: "m1" }).map((m) => m.messageId),
    ).toEqual(["m2"]);
    expect(board.messagesAfter("c1", { after: "m1", from: "user" })).toEqual(
      [],
    );
    expect(
      board
        .messagesAfter("c1", { after: "stale-cursor" })
        .map((m) => m.messageId),
    ).toEqual(["m1", "m2"]);
    expect(board.forBot("helper").map((c) => c.chatId)).toEqual(["c1"]);
    expect(board.forBot("other")).toEqual([]);
    board.stop();
  });
});
