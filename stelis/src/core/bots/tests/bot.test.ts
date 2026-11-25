import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../eventsourcing/definitions/command.js";
import {
  botOrigin,
  defineBot,
  parseToolInput,
  renderBotPrompt,
  recentBotMessages,
  isBotDef,
} from "../definitions/bot.js";

const Rebase = command(
  "Rebase",
  z.object({ branch: z.string(), force: z.boolean().optional() }),
);

describe("defineBot", () => {
  test("fills in empty tools and keeps the rest", () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    expect(bot).toEqual({
      id: "helper",
      name: "helper",
      configurable: {},
      config: {},
      state: undefined,
      newSessionPrompt: undefined,
      cwd: undefined,
      newSession: "true",
      mcpTools: [],
    });
  });

  test.each([undefined, "", " "])("rejects a missing or empty ID: %s", (id) => {
    expect(() =>
      defineBot({ id: id as string, name: "Helper", newSession: "true" }),
    ).toThrow(/non-empty ID/);
  });

  test("keeps identity independent of the display name", () => {
    const first = defineBot({
      id: "stable",
      name: "Original",
      newSession: "true",
    });
    const renamed = defineBot({ ...first, name: "Renamed" });
    expect(renamed.id).toBe(first.id);
    expect(renamed.name).toBe("Renamed");
    expect(isBotDef({ ...renamed, id: undefined })).toBe(false);
  });

  test("refuses an empty name or a missing command", () => {
    expect(() =>
      defineBot({ id: "helper", name: " ", newSession: "true" }),
    ).toThrow(/non-empty name/);
    expect(() =>
      defineBot({ id: "x", name: "x", newSession: 3 as unknown as string }),
    ).toThrow(/needs a `newSession`/);
  });

  test("rejects an invalid newSessionPrompt", () => {
    expect(() =>
      defineBot({
        id: "helper",
        name: "helper",
        newSession: "true",
        newSessionPrompt: 3 as unknown as string,
      }),
    ).toThrow("needs a `newSessionPrompt`");
  });

  test("a bot's origin carries its id", () => {
    expect(botOrigin("helper")).toBe("bot:helper");
  });
});

describe("renderBotPrompt", () => {
  test("leads with the prompt, then chat instructions without session IDs", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSessionPrompt: "  You are terse.  ",
      newSession: "true",
      mcpTools: [Rebase],
    });
    const prompt = renderBotPrompt(bot, "chat-1", "run-1", {});
    const [instructions, protocol, ...extra] = prompt.split("\n\n");
    expect(instructions).toBe("You are terse.");
    expect(protocol).toContain('bot "helper" in Stelis');
    expect(protocol).not.toMatch(/chat-1|run-1|runId|chatId/);
    expect(protocol).toContain("stelis_say");
    expect(protocol).not.toMatch(/wait|done/);
    expect(protocol).toContain("stelis_chat_history");
    expect(extra).toEqual([]);
    expect(prompt).not.toContain("Rebase");
    expect(prompt).not.toMatch(/stelis (say|run|wait|chat)|STELIS_RUN_ID|CLI/);
  });

  test("leaves tool discovery to MCP", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: "true",
      mcpTools: [Rebase],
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

  test("a resumed session gets the new messages and their attachments alone", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSessionPrompt: "Be brief.",
      newSession: "true",
    });
    const attachment = {
      attachmentId: "0193a0a0-0000-7000-8000-000000000000",
      filename: "plan.png",
      mediaType: "image/png",
      size: 3,
      path: "/uploads/plan.png",
      url: "http://localhost/plan.png",
    };
    const sent = (content: string, attachments?: (typeof attachment)[]) => ({
      messageId: content,
      chatId: "chat",
      from: "user" as const,
      content,
      at: "2026-11-25T12:00:00Z",
      ...(attachments === undefined ? {} : { attachments }),
    });

    const prompt = renderBotPrompt(
      bot,
      "chat",
      "run",
      {},
      {
        resume: "earlier-run",
        messages: [sent("send it to simplify"), sent("see this", [attachment])],
      },
    );

    expect(prompt).toBe(
      `send it to simplify\n\nsee this\n\nAttachments: ${JSON.stringify([attachment])}`,
    );
  });
});

describe("parseToolInput", () => {
  test("returns the parsed input, or the zod issues", () => {
    expect(parseToolInput(Rebase, { branch: "main" })).toEqual({
      success: true,
      data: { branch: "main" },
    });
    expect(parseToolInput(Rebase, { branch: 5 }).success).toBe(false);
    const rejected = parseToolInput(Rebase, { force: "yes" });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.issues.map((issue) => issue.path.join("."))).toEqual([
        "branch",
        "force",
      ]);
    }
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
    expect(
      recentBotMessages(history, [pending, current], 10 * 60_000, now),
    ).toEqual([boundary, recent, pending, current]);
    expect(
      recentBotMessages(history, [pending, current], 60 * 60_000, now),
    ).toEqual([old, boundary, recent, pending, current]);
    expect(recentBotMessages(history, [pending, current], 0, now)).toEqual([
      pending,
      current,
    ]);
    expect(recentBotMessages([], [pending, current], 0, now)).toEqual([
      pending,
      current,
    ]);
    expect(() => recentBotMessages(history, [current], -1, now)).toThrow(
      /withinMs must be a finite, non-negative number/,
    );
  });

  test("recognizes the new definition and rejects the old command-only shape", () => {
    expect(
      isBotDef(defineBot({ id: "helper", name: "helper", newSession: "true" })),
    ).toBe(true);
    expect(isBotDef({ name: "helper", command: "true", mcpTools: [] })).toBe(
      false,
    );
  });
});
