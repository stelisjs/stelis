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

test.each([cookbookBot, templateBot])("$name recovers from a first launch without a Claude session and retains the chat on later turns", async bot => {
  const directory = await mkdtemp(join(tmpdir(), "cookbook-bot-"));
  try {
    // A failed first launch leaves no Claude conversation to resume.
    await writeFile(join(directory, "claude"), `#!${process.execPath}
const args = process.argv.slice(2);
if (process.env.FAIL_START === "1") process.exit(1);
if (args.includes("--resume")) {
  console.error("No conversation found with session ID");
  process.exit(1);
}
console.log(JSON.stringify(args));
`, { mode: 0o755 });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ events: [] })));
    const firstMessage = { chatId: "chat", messageId: "m1", from: "user" as const,
      content: "Add my grandmother's soup", at: "2026-09-13T00:00:00Z" };
    const session: BotSession = {
      chatId: "chat", taskId: "first", botName: bot.name, stelisUrl: "http://localhost:1234",
      prompt: bot.persona!, message: firstMessage, sessions: [], history: async () => [firstMessage],
    };
    const launch = async (turn: BotSession, fail = false) => {
      const shape = turn.sessions.length ? bot.reopen ?? bot.command : bot.command;
      const command = typeof shape === "function" ? await shape(turn) : shape;
      const { stdout } = await run("/bin/sh", ["-c", command], {
        cwd: directory,
        env: { ...process.env, PATH: `${directory}${delimiter}${process.env.PATH}`, FAIL_START: fail ? "1" : "0" },
      });
      return JSON.parse(stdout) as string[];
    };
    await expect(launch(session, true)).rejects.toThrow();
    const retry = { ...firstMessage, messageId: "m2", content: "Please try again" };
    const queued = { ...firstMessage, messageId: "queued", content: "Also add a cake" };
    const second = await launch({ ...session, taskId: "second", sessions: ["first"], message: retry,
      history: async () => [firstMessage, retry, queued] });
    expect(second[second.indexOf("--session-id") + 1]).toBe("second");
    const prompt = second.at(-1)!;
    expect(prompt).toContain(firstMessage.content);
    expect(prompt.split(retry.content)).toHaveLength(2);
    expect(prompt).not.toContain(queued.content);

    const reply = { ...firstMessage, messageId: "m3", from: "bot" as const, content: "Which vegetables?" };
    const answer = { ...firstMessage, messageId: "m4", content: "Carrots and potatoes" };
    const third = await launch({ ...session, taskId: "third", sessions: ["first", "second"], message: answer,
      history: async () => [firstMessage, retry, reply, answer] });
    expect(third[third.indexOf("--session-id") + 1]).toBe("third");
    expect(third.at(-1)).toContain(reply.content);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
