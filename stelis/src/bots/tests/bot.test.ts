import { describe, expect, test } from "vitest";
import { z } from "zod";
import { command } from "../../event-store/command.js";
import { event } from "../../event-store/event.js";
import { defineWorkflow } from "../../tasks/workflow.js";
import {
  botOrigin,
  defineBot,
  isToolWorkflow,
  parseToolInput,
  renderBotPrompt,
  recentBotMessages,
  isBotDef,
} from "../bot.js";
import { splitMessage } from "../chat-service.js";

const Rebase = command("Rebase", z.object({ branch: z.string(), force: z.boolean().optional() }));
const Ticked = event("Ticked", z.object({}));
const rebaseFlow = defineWorkflow({ name: "rebaseFlow", trigger: Rebase, async handler() {} });
const tickFlow = defineWorkflow({ name: "tickFlow", trigger: Ticked, async handler() {} });

describe("defineBot", () => {
  test("fills in empty tools and connections and keeps the rest", () => {
    const bot = defineBot({ name: "helper", newSessionCli: "true" });
    expect(bot).toEqual({
      name: "helper",
      state: undefined,
      prompt: undefined,
      cwd: undefined,
      newSessionCli: "true",
      reopenSessionCli: undefined,
      mcpTools: [],
      connections: [],
    });
  });

  test("refuses an empty name or a missing command", () => {
    expect(() => defineBot({ name: " ", newSessionCli: "true" })).toThrow(/non-empty name/);
    expect(() => defineBot({ name: "x", newSessionCli: 3 as unknown as string })).toThrow(
      /needs a `newSessionCli`/,
    );
  });

  test("workflow tools require a command trigger", () => {
    expect(isToolWorkflow(rebaseFlow)).toBe(true);
    expect(isToolWorkflow(tickFlow)).toBe(false);
    expect(botOrigin("helper")).toBe("bot:helper");
  });
});

describe("renderBotPrompt", () => {
  test("leads with the prompt, then the chat protocol, then each tool with its schema", () => {
    const bot = defineBot({
      name: "helper",
      prompt: "  You are terse.  ",
      newSessionCli: "true",
      mcpTools: [rebaseFlow],
    });
    const prompt = renderBotPrompt(bot, "chat-1", "run-1", {});
    const [instructions, protocol, tools] = prompt.split("\n\n");
    expect(instructions).toBe("You are terse.");
    expect(protocol).toContain('bot "helper" in Stelis chat chat-1');
    expect(protocol).toContain("This session is run run-1");
    expect(protocol).toContain('taskId "run-1" and chatId "chat-1"');
    expect(protocol).toContain("stelis_say");
    expect(protocol).not.toMatch(/wait|done/);
    expect(protocol).toContain("stelis_chat_history");
    expect(tools).toContain("stelis_run_tool");
    expect(tools).toContain('taskId "run-1", chatId "chat-1"');
    expect(tools).toContain("workflowId as `taskId`");
    expect(tools).toContain("call `stelis_wait` again");
    expect(prompt).not.toMatch(/stelis (say|run|wait|chat)|STELIS_TASK_ID|CLI/);
    expect(tools).toContain('- rebaseFlow: sends command "Rebase"; input schema {');
    expect(tools).toContain('"branch"');
  });

  test("renders direct commands and workflows with distinct completion instructions", () => {
    const bot = defineBot({
      name: "helper",
      newSessionCli: "true",
      mcpTools: [Rebase, rebaseFlow],
    });
    const prompt = renderBotPrompt(bot, "chat", "run", {});
    expect(prompt).toContain("- Rebase: command; input schema");
    expect(prompt).toContain("Command tools return commandId, status");
    expect(prompt).toContain("Workflow tools return a workflowId");
    expect(parseToolInput(Rebase, { branch: "main" })).toEqual({
      success: true,
      data: { branch: "main" },
    });
    expect(parseToolInput(Rebase, { branch: 5 }).success).toBe(false);
    const commandsOnly = renderBotPrompt(
      defineBot({ name: "helper", newSessionCli: "true", mcpTools: [Rebase] }),
      "chat",
      "run",
      {},
    );
    expect(commandsOnly).not.toContain("Workflow tools return");
  });

  test("a bot without prompt or tools gets the protocol alone", () => {
    const prompt = renderBotPrompt(
      defineBot({ name: "helper", newSessionCli: "true" }),
      "chat-1",
      "run-1",
      {},
    );
    expect(prompt.startsWith('You are the bot "helper"')).toBe(true);
    expect(prompt).not.toContain("Tools");
  });
});

describe("parseToolInput", () => {
  test("returns the parsed input, or the zod issues", () => {
    expect(parseToolInput(rebaseFlow, { branch: "main" })).toEqual({
      success: true,
      data: { branch: "main" },
    });
    const rejected = parseToolInput(rebaseFlow, { force: "yes" });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.issues.map((issue) => issue.path.join("."))).toEqual(["branch", "force"]);
    }
  });
});

describe("splitMessage", () => {
  test("leaves a short message whole", () => {
    expect(splitMessage("hello", 10)).toEqual(["hello"]);
    expect(splitMessage("", 10)).toEqual([""]);
  });

  test("breaks at a newline in the window, then a space, then hard", () => {
    expect(splitMessage("one two\nthree four five", 10)).toEqual(["one two", "three four", "five"]);
    expect(splitMessage("abcdefghijklmnop", 5)).toEqual(["abcde", "fghij", "klmno", "p"]);
  });

  test("every piece fits the limit", () => {
    const text = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
    const pieces = splitMessage(text, 50);
    expect(pieces.every((piece) => piece.length <= 50)).toBe(true);
    expect(pieces.join(" ")).toBe(text);
  });
});

describe("recentBotMessages", () => {
  test("filters by time and log order, excluding pending and queued messages", () => {
    const now = Date.parse("2026-09-15T12:00:00Z");
    const message = (messageId: string, age: number) => ({
      messageId,
      chatId: "chat",
      from: "user" as const,
      content: messageId,
      at: new Date(now - age).toISOString(),
    });
    const old = message("old", 600_001);
    const boundary = message("boundary", 600_000);
    const recent = { ...message("reply", 60_000), from: "bot" as const };
    const pending = message("pending", 700_000);
    const current = message("current", 0);
    const queued = message("queued", 0);
    const history = [old, boundary, recent, pending, current, queued];
    expect(recentBotMessages(history, [pending, current], 10 * 60_000, now)).toEqual([
      boundary,
      recent,
    ]);
    expect(recentBotMessages(history, [pending, current], 60 * 60_000, now)).toEqual([
      old,
      boundary,
      recent,
    ]);
    expect(() => recentBotMessages(history, [current], -1, now)).toThrow(
      /withinMs must be a finite, non-negative number/,
    );
  });

  test("recognizes the new definition and rejects the old command-only shape", () => {
    expect(isBotDef(defineBot({ name: "helper", newSessionCli: "true" }))).toBe(true);
    expect(isBotDef({ name: "helper", command: "true", mcpTools: [], connections: [] })).toBe(
      false,
    );
  });
});
