import { botCommand } from "./bot-command.ts";
import { afterEach, expect, test, vi } from "vitest";
import { testLog } from "stelisjs/testing";
import type { BotSessionContext, ChatMessage } from "stelisjs";
import { LanguageChanged } from "../events/events.ts";
import { cookbookBot } from "../bots/bots.ts";
import { templateBot } from "../bots/template.ts";

const log = testLog();
afterEach(() => vi.unstubAllGlobals());

test("ProgrammerBot keeps English on first and later turns without reading the saved language", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ event: log(LanguageChanged.create({ language: "hr" })) }),
  );
  vi.stubGlobal("fetch", fetch);
  const message: ChatMessage = {
    chatId: "chat",
    messageId: "m",
    from: "user",
    content: "Dodaj pretraživanje",
    at: "2026-09-13T00:00:00Z",
  };
  const session: BotSessionContext = {
    chatId: "chat",
    taskId: "first",
    botName: templateBot.name,
    stelisUrl: "http://localhost:43210",
    message,
    messages: [message],
    sessions: [],
    history: async () => [],
    getMessages: async () => [],
  };
  for (const turn of [session, { ...session, taskId: "next", sessions: ["first"] }]) {
    const command = await botCommand(templateBot, turn);
    expect(command).toContain(
      "Always communicate in English, regardless of the cookbook language.",
    );
    expect(command).not.toContain("Saved language code:");
    expect(command).not.toContain("use that newer value");
  }
  expect(fetch).not.toHaveBeenCalled();
});

test.each([cookbookBot])(
  "$name reads the latest saved language before each generated prompt",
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
    const message: ChatMessage = {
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
      messages: [message],
      sessions: [],
      history: async () => [],
      getMessages: async () => [],
    };
    const first = await botCommand(bot, session);
    expect(first).toContain("Saved language code: en.");
    expect(first).not.toMatch(/English|Croatian/);
    const next = await botCommand(bot, { ...session, taskId: "next", sessions: ["first"] });
    expect(next).toContain("Saved language code: hr.");
    expect(next).toContain(bot.reopenSessionCli ? "--resume first" : "--session-id next");
    expect(next).toContain(bot.reopenSessionCli ? "run next" : "--session-id next");
    expect(next).not.toMatch(/English|Croatian/);
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://localhost:43210/api/events/last?type=LanguageChanged",
      "http://localhost:43210/api/events/last?type=LanguageChanged",
    ]);
  },
);
