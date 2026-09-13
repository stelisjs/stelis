import { afterEach, expect, test, vi } from "vitest";
import { testLog } from "stelisjs/testing";
import type { BotSession } from "stelisjs";
import { LanguageChanged } from "../events/events.ts";
import { cookbookBot } from "../bots/bots.ts";

const log = testLog();
afterEach(() => vi.unstubAllGlobals());

test.each([cookbookBot])("$name reads the latest saved language before each generated prompt", async bot => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ events: [] }))
    .mockResolvedValueOnce(Response.json({ events: [
      log(LanguageChanged.create({ language: "en" })),
      log(LanguageChanged.create({ language: "hr" })),
    ] }));
  vi.stubGlobal("fetch", fetch);
  const session: BotSession = {
    chatId: "chat", taskId: "first", botName: bot.name, stelisUrl: "http://localhost:43210",
    prompt: bot.persona!, message: { chatId: "chat", messageId: "m", from: "user", content: "Hello", at: "2026-09-13T00:00:00Z" },
    sessions: [], history: async () => [],
  };
  const first = typeof bot.command === "function" ? await bot.command(session) : bot.command;
  expect(first).toContain("Saved language code: en.");
  expect(first).not.toMatch(/English|Croatian/);
  const shape = bot.reopen ?? bot.command;
  const next = typeof shape === "function" ? await shape({ ...session, taskId: "next", sessions: ["first"] }) : shape;
  expect(next).toContain("Saved language code: hr.");
  expect(next).toContain("--session-id next");
  expect(next).not.toMatch(/English|Croatian/);
  expect(fetch.mock.calls.map(call => call[0])).toEqual([
    "http://localhost:43210/api/events?types=LanguageChanged",
    "http://localhost:43210/api/events?types=LanguageChanged",
  ]);
});
