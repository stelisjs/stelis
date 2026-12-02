import { resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { shellQuote, type BotSession } from "stelisjs";
import { defineBot } from "stelisjs/bots/claude";
import { command } from "stelisjs/events";

const ReadNotes = command("ReadNotes", z.object({}));

const notes = defineBot({
  id: "notes",
  name: "Notes",
  model: "sonnet",
  effort: "low",
  tools: [ReadNotes],
  instructions: "You keep the notes.",
  mcpConfig: "config/mcp.json",
  allowedTools: ({ cwd }) => (cwd === undefined ? [] : ["Bash(git:*)"]),
});

const session: BotSession = {
  prompt: "What's in the notes?",
  runId: "run-2",
  channelId: "notes",
  mcpTools: notes.mcpTools,
};

function newSession(session: BotSession) {
  if (typeof notes.newSession === "string") {
    throw new Error("A Claude bot builds the command from its session.");
  }
  return notes.newSession(session, notes.config);
}

const appFile = (path: string) => shellQuote(resolve(process.cwd(), path));

test("a new session starts claude with the Stelis tools allowed", () => {
  expect(newSession(session)).toBe(
    [
      "claude --model sonnet --effort low",
      `--mcp-config ${appFile("config/mcp.json")} --strict-mcp-config`,
      "--allowedTools mcp__stelis__sendMessage,mcp__stelis__getMessage,mcp__stelis__getMessages,mcp__stelis__ReadNotes --permission-mode dontAsk",
      `--settings ${appFile(".claude/bot-hooks.json")}`,
      "--session-id run-2",
      `'What'\\''s in the notes?'`,
    ].join(" "),
  );
});

test("a resumed session continues the earlier one with the extra tools of its thread", () => {
  expect(newSession({ ...session, resume: "run-1", cwd: "/tmp/thread" })).toBe(
    [
      "claude --model sonnet --effort low",
      `--mcp-config ${appFile("config/mcp.json")} --strict-mcp-config`,
      "--allowedTools 'Bash(git:*),mcp__stelis__sendMessage,mcp__stelis__getMessage,mcp__stelis__getMessages,mcp__stelis__ReadNotes' --permission-mode dontAsk",
      `--settings ${appFile(".claude/bot-hooks.json")}`,
      "--resume run-1",
      `'What'\\''s in the notes?'`,
    ].join(" "),
  );
});

test("every MCP config goes to --mcp-config, a relative one from the app's root and an absolute one as it is", () => {
  const several = defineBot({
    id: "notes",
    name: "Notes",
    model: "sonnet",
    effort: "low",
    tools: [],
    instructions: "You keep the notes.",
    mcpConfig: [".mcp.json", "/home/me/notes/.mcp.json"],
  });
  const command = (
    several.newSession as Exclude<typeof several.newSession, string>
  )(session, several.config);
  expect(command).toContain(
    `--mcp-config ${appFile(".mcp.json")} /home/me/notes/.mcp.json --strict-mcp-config`,
  );
});

test("a bot with a cwd hands it to its sessions", () => {
  const inTarget = defineBot({
    id: "notes",
    name: "Notes",
    model: "sonnet",
    effort: "low",
    tools: [],
    instructions: "You keep the notes.",
    cwd: "/home/me/notes",
  });
  expect(inTarget.cwd).toBe("/home/me/notes");
  expect(notes.cwd).toBeUndefined();
});
