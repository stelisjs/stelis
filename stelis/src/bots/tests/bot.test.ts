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
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    expect(bot).toEqual({
      id: "helper",
      name: "helper",
      state: undefined,
      newSessionPrompt: undefined,
      reopenedSessionPrompt: undefined,
      cwd: undefined,
      newSession: "true",
      reopenSession: undefined,
      mcpTools: [],
      connections: [],
    });
  });

  test.each([undefined, "", " "])("rejects a missing or empty ID: %s", (id) => {
    expect(() => defineBot({ id: id as string, name: "Helper", newSession: "true" })).toThrow(
      /non-empty ID/,
    );
  });

  test("keeps identity independent of the display name", () => {
    const first = defineBot({ id: "stable", name: "Original", newSession: "true" });
    const renamed = defineBot({ ...first, name: "Renamed" });
    expect(renamed.id).toBe(first.id);
    expect(renamed.name).toBe("Renamed");
    const { id, ...withoutId } = renamed;
    expect(isBotDef(withoutId)).toBe(false);
  });

  test("refuses an empty name or a missing command", () => {
    expect(() => defineBot({ id: "helper", name: " ", newSession: "true" })).toThrow(
      /non-empty name/,
    );
    expect(() => defineBot({ id: "x", name: "x", newSession: 3 as unknown as string })).toThrow(
      /needs a `newSession`/,
    );
  });

  test.each(["newSessionPrompt", "reopenedSessionPrompt"] as const)(
    "rejects an invalid %s",
    (key) => {
      expect(() =>
        defineBot({
          id: "helper",
          name: "helper",
          newSession: "true",
          [key]: 3 as unknown as string,
        }),
      ).toThrow(`needs a \`${key}\``);
    },
  );

  test("workflow tools require a command trigger", () => {
    expect(isToolWorkflow(rebaseFlow)).toBe(true);
    expect(isToolWorkflow(tickFlow)).toBe(false);
    expect(botOrigin("helper")).toBe("bot:helper");
  });

  test.each([-1, NaN, Infinity, "300000", undefined])(
    "rejects invalid reopen windows: %s",
    (withinMs) => {
      expect(() =>
        defineBot({
          id: "helper",
          name: "helper",
          newSession: "true",
          reopenSession: { withinMs: withinMs as number, command: "true" },
        }),
      ).toThrow(/reopenSession.withinMs must be a finite, non-negative number/);
    },
  );

  test("requires a reopen command and accepts a literal command", () => {
    expect(() =>
      defineBot({
        id: "helper",
        name: "helper",
        newSession: "true",
        reopenSession: { withinMs: 300_000, command: undefined as unknown as string },
      }),
    ).toThrow(/reopenSession.command/);
    expect(
      defineBot({
        id: "helper",
        name: "helper",
        newSession: "true",
        reopenSession: { withinMs: 300_000, command: "resume" },
      }).reopenSession,
    ).toEqual({ withinMs: 300_000, command: "resume" });
  });
});

describe("renderBotPrompt", () => {
  test("leads with the prompt, then chat instructions without session IDs", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSessionPrompt: "  You are terse.  ",
      newSession: "true",
      mcpTools: [rebaseFlow],
    });
    const prompt = renderBotPrompt(bot, "chat-1", "run-1", {});
    const [instructions, protocol, ...extra] = prompt.split("\n\n");
    expect(instructions).toBe("You are terse.");
    expect(protocol).toContain('bot "helper" in Stelis');
    expect(protocol).not.toMatch(/chat-1|run-1|taskId|chatId/);
    expect(protocol).toContain("stelis_say");
    expect(protocol).not.toMatch(/wait|done/);
    expect(protocol).toContain("stelis_chat_history");
    expect(extra).toEqual([]);
    expect(prompt).not.toContain("rebaseFlow");
    expect(prompt).not.toMatch(/stelis (say|run|wait|chat)|STELIS_TASK_ID|CLI/);
  });

  test("reopens with its own prompt, falling back only when omitted", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: "true",
      newSessionPrompt: "Start fresh.",
      reopenedSessionPrompt: "Continue here.",
    });
    expect(renderBotPrompt(bot, "chat", "run", {}, false)).toMatch(/^Start fresh\./);
    expect(renderBotPrompt(bot, "chat", "run", {}, true)).toMatch(/^Continue here\./);
    expect(
      renderBotPrompt({ ...bot, reopenedSessionPrompt: undefined }, "chat", "run", {}, true),
    ).toMatch(/^Start fresh\./);
    expect(renderBotPrompt({ ...bot, reopenedSessionPrompt: "" }, "chat", "run", {}, true)).toMatch(
      /^You are the bot/,
    );
  });

  test("leaves command and workflow discovery to MCP", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: "true",
      mcpTools: [Rebase, rebaseFlow],
    });
    expect(renderBotPrompt(bot, "chat", "run", {})).toBe(
      renderBotPrompt({ ...bot, mcpTools: [] }, "chat", "run", {}),
    );
  });

  test("a bot without prompt or tools gets the protocol alone", () => {
    const prompt = renderBotPrompt(
      defineBot({ id: "helper", name: "helper", newSession: "true" }),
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
    expect(parseToolInput(Rebase, { branch: "main" })).toEqual({
      success: true,
      data: { branch: "main" },
    });
    expect(parseToolInput(Rebase, { branch: 5 }).success).toBe(false);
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
  test("includes pending messages once regardless of age and excludes later queued messages", () => {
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
      pending,
      current,
    ]);
    expect(recentBotMessages(history, [pending, current], 60 * 60_000, now)).toEqual([
      old,
      boundary,
      recent,
      pending,
      current,
    ]);
    expect(recentBotMessages(history, [pending, current], 0, now)).toEqual([pending, current]);
    expect(recentBotMessages([], [pending, current], 0, now)).toEqual([pending, current]);
    expect(() => recentBotMessages(history, [current], -1, now)).toThrow(
      /withinMs must be a finite, non-negative number/,
    );
  });

  test("recognizes the new definition and rejects the old command-only shape", () => {
    expect(isBotDef(defineBot({ id: "helper", name: "helper", newSession: "true" }))).toBe(true);
    expect(isBotDef({ name: "helper", command: "true", mcpTools: [], connections: [] })).toBe(
      false,
    );
  });
});
