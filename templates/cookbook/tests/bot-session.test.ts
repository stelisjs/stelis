import { botCommand, messageQuery } from "./bot-command.ts";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, test, vi } from "vitest";
import type { BotSessionContext } from "stelisjs";
import { cookbookBot } from "../bots/bots.ts";
import { templateBot } from "../bots/template.ts";

const run = promisify(execFile);
const CHAT_HISTORY_WINDOW_MS = 5 * 60 * 1000;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([cookbookBot, templateBot])(
  "$name recovers from a first launch without a Claude session and continues on later turns",
  async (bot) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-13T00:01:00Z"));
    const directory = await mkdtemp(join(tmpdir(), "cookbook-bot-"));
    try {
      // A failed first launch leaves no Claude conversation to resume; a later one does.
      await writeFile(
        join(directory, "claude"),
        `#!${process.execPath}
const args = process.argv.slice(2);
if (process.env.FAIL_START === "1") process.exit(1);
if (args[args.indexOf("--resume") + 1] === "first") {
  console.error("No conversation found with session ID");
  process.exit(1);
}
console.log(JSON.stringify(args));
`,
        { mode: 0o755 },
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ event: null })),
      );
      const firstMessage = {
        chatId: "chat",
        messageId: "m1",
        from: "user" as const,
        content: "Add my grandmother's soup",
        at: "2026-09-13T00:00:00Z",
      };
      const session: BotSessionContext = {
        chatId: "chat",
        taskId: "first",
        botName: bot.name,
        stelisUrl: "http://localhost:1234",
        message: firstMessage,
        sessions: [],
        history: async () => [firstMessage],
        getMessages: messageQuery([firstMessage]),
        getPendingMessages: messageQuery([firstMessage]),
      };
      const launch = async (turn: BotSessionContext, fail = false) => {
        const command = await botCommand(bot, turn);
        const { stdout } = await run("/bin/sh", ["-c", command], {
          cwd: directory,
          env: {
            ...process.env,
            PATH: `${directory}${delimiter}${process.env.PATH}`,
            FAIL_START: fail ? "1" : "0",
          },
        });
        return JSON.parse(stdout) as string[];
      };
      await expect(launch(session, true)).rejects.toThrow();
      // The failed launch is not among the chat's succeeded sessions, so the retry starts afresh.
      const retry = { ...firstMessage, messageId: "m2", content: "Please try again" };
      const queued = { ...firstMessage, messageId: "queued", content: "Also add a cake" };
      const second = await launch({
        ...session,
        taskId: "second",
        sessions: [],
        message: retry,
        history: async () => [firstMessage, retry, queued],
        getMessages: messageQuery([retry], [firstMessage]),
        getPendingMessages: messageQuery([retry]),
      });
      expect(second[second.indexOf("--session-id") + 1]).toBe("second");
      const prompt = second.at(-1)!;
      expect(prompt).toContain(firstMessage.content);
      expect(prompt.split(retry.content)).toHaveLength(2);
      expect(prompt).not.toContain(queued.content);
      if (bot === cookbookBot) {
        expect(second[second.indexOf("--allowedTools") + 1]).toContain("WebSearch,WebFetch");
        expect(prompt).toContain("expectedRevision");
        expect(prompt).toContain("ask in chat, end the turn");
        expect(prompt).not.toContain("Call WorkflowStatus at the start of each turn");
      } else {
        expect(prompt).toContain("Ask the human directly in chat");
      }

      const reply = {
        ...firstMessage,
        messageId: "m3",
        from: "bot" as const,
        content: "Which vegetables?",
      };
      const answer = { ...firstMessage, messageId: "m4", content: "Carrots and potatoes" };
      const third = await launch({
        ...session,
        taskId: "third",
        sessions: ["second"],
        message: answer,
        history: async () => [firstMessage, retry, reply, answer],
        getMessages: messageQuery([answer], [firstMessage, retry, reply]),
        getPendingMessages: messageQuery([answer]),
      });
      if (bot.reopenSession) {
        // Guesteau resumes the conversation that succeeded and sends only what is new.
        expect(third[third.indexOf("--resume") + 1]).toBe("second");
        expect(third.at(-1)).not.toContain("run third");
        expect(third.at(-1)).toContain(answer.content);
        expect(third.at(-1)).not.toContain(reply.content);
      } else {
        expect(third[third.indexOf("--session-id") + 1]).toBe("third");
        expect(third.at(-1)).toContain(reply.content);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test.each([cookbookBot, templateBot])(
  "$name inlines only recent history and explains how to read older messages",
  async (bot) => {
    const now = Date.parse("2026-09-15T12:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ event: null })),
    );
    const message = (content: string, age: number, from: "user" | "bot" = "user") => ({
      chatId: "chat-history-test",
      messageId: content,
      from,
      content,
      at: new Date(now - age).toISOString(),
    });
    const oldUser = message("old user context", CHAT_HISTORY_WINDOW_MS + 1);
    const oldBot = message("old bot context", CHAT_HISTORY_WINDOW_MS + 1, "bot");
    const boundary = message("boundary context", CHAT_HISTORY_WINDOW_MS);
    const recentReply = message("recent bot reply", 60_000, "bot");
    const delayedRequest = message("delayed pending request", CHAT_HISTORY_WINDOW_MS + 1);
    const request = message("current request", 0);
    const queued = message("queued for next turn", 0);
    const session: BotSessionContext = {
      chatId: request.chatId,
      taskId: "run",
      botName: bot.name,
      stelisUrl: "http://localhost:1234",
      message: request,
      sessions: [],
      getMessages: vi.fn(messageQuery([delayedRequest, request], [boundary, recentReply])),
      getPendingMessages: vi.fn(messageQuery([delayedRequest, request])),
      history: async () => [
        oldUser,
        oldBot,
        boundary,
        recentReply,
        delayedRequest,
        request,
        queued,
      ],
    };
    const command = await botCommand(bot, session);
    expect(command).not.toContain(oldUser.content);
    expect(command).not.toContain(oldBot.content);
    expect(command).toContain(boundary.content);
    expect(command).toContain(recentReply.content);
    expect(command.indexOf(boundary.content)).toBeLessThan(command.indexOf(recentReply.content));
    expect(command.split(`"content":"${delayedRequest.content}"`)).toHaveLength(2);
    expect(command.split(`"content":"${request.content}"`)).toHaveLength(2);
    expect(command).not.toContain(queued.content);
    expect(command).toContain("Recent chat messages and pending requests, oldest first:");
    expect(command.split("Use `stelis_chat_history` when you need more context.")).toHaveLength(2);
    expect(command).toContain('"messageId":"boundary context"');

    expect(session.getMessages).toHaveBeenCalledWith({ withinMs: CHAT_HISTORY_WINDOW_MS });
    if (bot === cookbookBot) {
      expect(session.getPendingMessages).toHaveBeenCalledWith();
    } else {
      expect(session.getPendingMessages).not.toHaveBeenCalled();
    }
    expect(session.getMessages).toHaveBeenCalledTimes(1);
    session.getMessages = messageQuery([delayedRequest, request]);
    const withoutRecent = await botCommand(bot, session);
    expect(withoutRecent).not.toContain(boundary.content);
    expect(withoutRecent).not.toContain(recentReply.content);
    expect(withoutRecent.split(`"content":"${delayedRequest.content}"`)).toHaveLength(2);
    expect(withoutRecent.split(`"content":"${request.content}"`)).toHaveLength(2);
    expect(withoutRecent).toContain(request.content);
    expect(withoutRecent).toContain("stelis_chat_history");
  },
);
