import { botCommand, messageQuery } from "./bot-command.ts";
import { afterEach, expect, test, vi } from "vitest";
import { testLog } from "stelisjs/testing";
import type { BotChatMessage, BotSessionContext } from "stelisjs";
import { LanguageChanged } from "../events/events.ts";
import { cookbookBot } from "./seeded-bot.ts";

const log = testLog();
afterEach(() => vi.unstubAllGlobals());

test.each([cookbookBot])(
  "$name reads the latest saved language for each fresh conversation",
  async (bot) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ event: null }))
      .mockResolvedValueOnce(
        Response.json({
          event: log(LanguageChanged.create({ language: "hr" })),
        }),
      );
    vi.stubGlobal("fetch", fetch);
    const message: BotChatMessage = {
      chatId: "chat",
      messageId: "m",
      from: "user",
      content: "Hello",
      at: "2026-09-13T00:00:00Z",
    };
    const session: BotSessionContext = {
      chatId: "chat",
      taskId: "first",
      botName: bot.name,
      stelisUrl: "http://localhost:43210",
      message,
      sessions: [],
      history: async () => [],
      getMessages: messageQuery([message]),
      getPendingMessages: messageQuery([message]),
    };
    const first = await botCommand(bot, session);
    expect(first).toContain("Saved language: en.");
    expect(first).not.toMatch(/English|Croatian/);
    const next = await botCommand(bot, { ...session, taskId: "next" });
    expect(next).toContain("Saved language: hr.");
    expect(next).toContain("--session-id next");
    expect(next).not.toMatch(/English|Croatian/);
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://localhost:43210/api/events/last?type=LanguageChanged",
      "http://localhost:43210/api/events/last?type=LanguageChanged",
    ]);
  },
);
