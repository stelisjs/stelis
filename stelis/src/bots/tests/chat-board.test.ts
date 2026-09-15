import { describe, expect, test } from "vitest";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  stelisEvents,
} from "../../stelisEvents.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";
import { ChatBoard, foldChat, type ChatMap } from "../chat-board.js";

const registry = buildEventRegistry(stelisEvents);

function freshLog(): EventLog {
  return new EventLog({ store: new MemoryStore(), registry });
}

describe("foldChat", () => {
  test("opens a chat and appends messages from both sides in log order", async () => {
    const log = freshLog();
    const [opened] = await log.append(
      ChatOpened.create({ chatId: "c1", bot: "helper", channel: { kind: "api" } }),
      { origin: "bot:helper", correlationId: "c1" },
    );
    const [received] = await log.append(
      ChatMessageReceived.create({
        chatId: "c1",
        messageId: "m1",
        content: "hi",
        author: { id: "u1", name: "Ann" },
      }),
      { origin: "bot:helper" },
    );
    const [sent] = await log.append(
      ChatMessageSent.create({ chatId: "c1", messageId: "m2", content: "hello" }),
      { origin: "bot:helper" },
    );

    let state: ChatMap = new Map();
    for (const event of [opened!, received!, sent!]) state = foldChat(state, event);

    const chat = state.get("c1")!;
    expect(chat.bot).toBe("helper");
    expect(chat.channel).toEqual({ kind: "api" });
    expect(chat.openedPosition).toBe(opened!.position);
    expect(chat.messages).toEqual([
      {
        messageId: "m1",
        chatId: "c1",
        from: "user",
        content: "hi",
        author: { id: "u1", name: "Ann" },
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
      ChatMessageSent.create({ chatId: "nope", messageId: "m1", content: "x" }),
      { origin: "bot:helper" },
    );
    const warnings: string[] = [];
    const state: ChatMap = new Map();
    expect(foldChat(state, stray!, (m) => warnings.push(m))).toBe(state);
    expect(warnings).toEqual(['Ignoring stelis.ChatMessageSent for unknown chat "nope".']);
  });
});

describe("ChatBoard", () => {
  test("replays history, follows the live tail, and tells listeners about live events only", async () => {
    const log = freshLog();
    await log.append(
      ChatOpened.create({
        chatId: "c1",
        bot: "helper",
        channel: { kind: "discord", connectionId: "team", channelId: "55" },
      }),
      { origin: "bot:helper" },
    );
    await log.append(
      ChatMessageReceived.create({ chatId: "c1", messageId: "m1", content: "old" }),
      { origin: "bot:helper" },
    );

    const board = new ChatBoard({ log });
    const seen: string[] = [];
    board.onEvent((event) => seen.push(event.type));
    await board.start();
    expect(seen).toEqual([]);
    expect(board.forDiscordChannel("team", "55")?.chatId).toBe("c1");
    expect(board.forDiscordChannel("team", "56")).toBeUndefined();
    expect(board.position).toBe(2);

    const [live] = await log.append(
      ChatMessageSent.create({ chatId: "c1", messageId: "m2", content: "new" }),
      { origin: "bot:helper" },
    );
    await tick();
    await tick();
    expect(seen).toEqual(["stelis.ChatMessageSent"]);
    expect(board.eventIdOf("m2")).toBe(live!.id);
    expect(board.messagesAfter("c1").map((m) => m.messageId)).toEqual(["m1", "m2"]);
    expect(board.messagesAfter("c1", "m1").map((m) => m.messageId)).toEqual(["m2"]);
    expect(board.messagesAfter("c1", "m1", "user")).toEqual([]);
    expect(board.messagesAfter("c1", "stale-cursor").map((m) => m.messageId)).toEqual(["m1", "m2"]);
    expect(board.forBot("helper").map((c) => c.chatId)).toEqual(["c1"]);
    expect(board.forBot("other")).toEqual([]);
    board.stop();
  });
});
