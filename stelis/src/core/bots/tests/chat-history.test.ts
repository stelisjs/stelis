import { describe, expect, test } from "vite-plus/test";
import type { ChatMessage } from "../definitions/bot.js";
import { readChatHistory } from "../projections/chat-history.js";
import { UnknownChatMessage } from "../errors/bot-errors.js";

const messages: ChatMessage[] = Array.from({ length: 25 }, (_, index) => ({
  chatId: "chat",
  messageId: `m${index + 1}`,
  from: index % 2 === 0 ? "user" : "bot",
  content: `Message ${index + 1}`,
  at: "2026-09-15T12:00:00Z",
}));
const ids = (page: { messages: ChatMessage[] }) =>
  page.messages.map((m) => m.messageId);

describe("chat history pages", () => {
  test("pages backward without overlap, even when new messages arrive", () => {
    const first = readChatHistory(messages);
    expect(ids(first)).toEqual([
      "m25",
      "m24",
      "m23",
      "m22",
      "m21",
      "m20",
      "m19",
      "m18",
      "m17",
      "m16",
    ]);
    expect(first.nextCursor).toBe("m16");
    const updated = [...messages, { ...messages[0]!, messageId: "m26" }];
    const second = readChatHistory(updated, { before: first.nextCursor });
    expect(ids(second)).toEqual([
      "m15",
      "m14",
      "m13",
      "m12",
      "m11",
      "m10",
      "m9",
      "m8",
      "m7",
      "m6",
    ]);
    const last = readChatHistory(updated, { before: second.nextCursor });
    expect(ids(last)).toEqual(["m5", "m4", "m3", "m2", "m1"]);
    expect(last.nextCursor).toBeUndefined();
    expect(readChatHistory(messages, { before: "m1" })).toEqual({
      messages: [],
    });
    expect(messages[0]!.messageId).toBe("m1");
  });

  test("reads exclusive intervals in either direction and handles exact page sizes", () => {
    const first = readChatHistory(messages, {
      after: "m5",
      before: "m10",
      order: "asc",
      limit: 2,
    });
    expect(ids(first)).toEqual(["m6", "m7"]);
    const last = readChatHistory(messages, {
      after: first.nextCursor,
      before: "m10",
      order: "asc",
      limit: 2,
    });
    expect(ids(last)).toEqual(["m8", "m9"]);
    expect(last.nextCursor).toBeUndefined();
    expect(
      ids(readChatHistory(messages, { after: "m5", before: "m10", limit: 2 })),
    ).toEqual(["m9", "m8"]);
    expect(ids(readChatHistory(messages, { after: "m23" }))).toEqual([
      "m25",
      "m24",
    ]);
    expect(readChatHistory(messages, { before: "m5", after: "m5" })).toEqual({
      messages: [],
    });
    expect(readChatHistory(messages, { before: "m5", after: "m10" })).toEqual({
      messages: [],
    });
    expect(readChatHistory([])).toEqual({ messages: [] });
  });

  test.each(["before", "after"] as const)(
    "rejects an unknown %s cursor",
    (cursor) => {
      expect(() =>
        readChatHistory(messages, { [cursor]: "another-chat-message" }),
      ).toThrow(UnknownChatMessage);
    },
  );

  test.each([0, -1, 101, 1.5, Infinity, NaN])(
    "rejects invalid limit %s",
    (limit) => {
      expect(() => readChatHistory(messages, { limit })).toThrow();
    },
  );

  test("caps a large chat at the requested maximum", () => {
    const large = Array.from({ length: 150 }, (_, index) => ({
      ...messages[0]!,
      messageId: `large-${index}`,
    }));
    const page = readChatHistory(large, { limit: 100 });
    expect(page.messages).toHaveLength(100);
    expect(page.nextCursor).toBe("large-50");
  });
});
