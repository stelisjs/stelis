import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, test, vi } from "vitest";
import type { BotSession } from "stelisjs";
import { cookbookBot } from "../bots/bots.ts";
import { templateBot } from "../bots/template.ts";

const run = promisify(execFile);
afterEach(() => vi.unstubAllGlobals());

test.each([cookbookBot, templateBot])(
  "$name recovers from a first launch without a Claude session and continues on later turns",
  async (bot) => {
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
      const session: BotSession = {
        chatId: "chat",
        taskId: "first",
        botName: bot.name,
        stelisUrl: "http://localhost:1234",
        prompt: bot.persona!,
        message: firstMessage,
        messages: [firstMessage],
        sessions: [],
        history: async () => [firstMessage],
      };
      const launch = async (turn: BotSession, fail = false) => {
        const shape = turn.sessions.length ? (bot.reopen ?? bot.command) : bot.command;
        const command = typeof shape === "function" ? await shape(turn) : shape;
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
        messages: [retry],
        history: async () => [firstMessage, retry, queued],
      });
      expect(second[second.indexOf("--session-id") + 1]).toBe("second");
      const prompt = second.at(-1)!;
      expect(prompt).toContain(firstMessage.content);
      expect(prompt.split(retry.content)).toHaveLength(2);
      expect(prompt).not.toContain(queued.content);
      if (bot === cookbookBot) {
        expect(second[second.indexOf("--allowedTools") + 1]).toContain("WebSearch,WebFetch");
        expect(prompt).toContain("expectedRevision");
        expect(prompt).toContain("Ask the human directly in chat");
        expect(prompt).not.toContain("stelis_ask");
        expect(prompt).not.toContain("taskId=askId");
        expect(prompt).not.toContain("Call WorkflowStatus at the start of each turn");
      } else {
        expect(prompt).toContain("taskId=askId");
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
        messages: [answer],
        history: async () => [firstMessage, retry, reply, answer],
      });
      if (bot.reopen) {
        // Guesteau resumes the conversation that succeeded and sends only what is new.
        expect(third[third.indexOf("--resume") + 1]).toBe("second");
        expect(third.at(-1)).toContain("run third");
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
