import { afterEach, expect, test, vi } from "vitest";
import { instantiateDynamicBot, resolveBotState, toolName, type BotSessionContext } from "stelisjs";
import config from "../config.ts";
import { claudeTemplate } from "../bots/claude-template.ts";
import { botCommand, messageQuery } from "./bot-command.ts";

afterEach(() => vi.unstubAllGlobals());

test("the registered template applies chosen settings to fresh and reopened cookbook sessions", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ event: null })),
  );
  expect(config.dynamicBotTemplates).toContain(claudeTemplate);
  const bot = instantiateDynamicBot(claudeTemplate, "My chef", "My chef", {
    model: "claude-opus-5",
    effort: "low",
    allowedTools: ["Read", "ReadCookbook"],
  });
  expect(bot.mcpTools.map(toolName)).toEqual([
    "WorkflowStatus",
    "ReadCookbook",
    "AddRecipe",
    "EditRecipe",
    "UpdatePantry",
    "ScanRecipe",
    "PictureIngredients",
  ]);
  const message = {
    chatId: "chat",
    messageId: "message",
    from: "user" as const,
    content: "Help with soup",
    at: new Date().toISOString(),
  };
  const session: BotSessionContext = {
    chatId: "chat",
    runId: "run",
    botName: bot.name,
    stelisUrl: "http://localhost:1234",
    message,
    sessions: [],
    history: async () => [message],
    getPendingMessages: vi.fn(messageQuery([message])),
    getMessages: vi.fn(messageQuery([message])),
  };
  const fresh = await botCommand(bot, session);
  expect(fresh).toContain("--model claude-opus-5 --effort low");
  expect(fresh).toContain(
    "--allowedTools Read,mcp__stelis__ReadCookbook,mcp__stelis__stelis_get_run,mcp__stelis__stelis_say,mcp__stelis__stelis_chat_history",
  );
  expect(fresh).toContain("Manage recipes and pantry stock");
  expect(fresh).toContain(".claude/bot-hooks.json");
  expect(fresh).toContain("Reply in en.");
  expect(fresh).toContain("Help with soup");
  expect(session.getPendingMessages).toHaveBeenCalledOnce();
  expect(session.getMessages).toHaveBeenCalledExactlyOnceWith({ withinMs: 5 * 60_000 });
  const reopened = await botCommand(bot, { ...session, sessions: ["run"] });
  expect(reopened).toContain("--resume run");
  expect(reopened).toContain("--model claude-opus-5 --effort low");
  expect(reopened).toContain("Help with soup");
  const terminal = bot.reopenTerminal;
  if (typeof terminal !== "function") {
    throw new Error("The template reopens no terminal.");
  }
  const state = await resolveBotState(bot, session);
  expect(terminal({ ...session, prompt: "" }, state, bot.config)).toBe(
    "claude --model claude-opus-5 --effort low --resume run",
  );
  expect(terminal({ ...session, sessions: ["first"], prompt: "" }, state, bot.config)).toBe(
    "claude --model claude-opus-5 --effort low --resume first",
  );
});
