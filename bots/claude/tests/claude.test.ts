import { resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  defineBotTemplate as defineTemplate,
  instantiateBot,
  shellQuote,
  type BotSession,
} from "stelisjs";
import {
  defineBotTemplate,
  type ClaudeBotTemplateSpec,
} from "stelisjs/bots/claude";
import { command } from "stelisjs/events";

const ReadNotes = command("ReadNotes", z.object({}));

const notesBot = (spec: Partial<ClaudeBotTemplateSpec>) =>
  instantiateBot(
    defineTemplate(
      defineBotTemplate({
        name: "notes",
        model: "sonnet",
        effort: "low",
        tools: [],
        instructions: "You keep the notes.",
        ...spec,
      }),
    ),
    "notes",
    "Notes",
    { model: "sonnet", effort: "low" },
  );

const notes = notesBot({
  tools: [ReadNotes],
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
      "--allowedTools mcp__stelis__sendMessage,mcp__stelis__getMessage,mcp__stelis__getMessages,mcp__stelis__listChannels,mcp__stelis__joinChannel,mcp__stelis__leaveChannel,mcp__stelis__openThread,mcp__stelis__forwardMessages,mcp__stelis__setThreadStatus,mcp__stelis__setSubscription,mcp__stelis__finishStage,mcp__stelis__answerStage,mcp__stelis__skipStage,mcp__stelis__writeProfile,mcp__stelis__listTriggers,mcp__stelis__setTrigger,mcp__stelis__removeTrigger,mcp__stelis__ReadNotes --permission-mode dontAsk",
      `--settings ${appFile(".claude/bot-hooks.json")}`,
      "--session-id run-2",
      `'What'\\''s in the notes?'`,
    ].join(" "),
  );
});

test("a session adds the plugin directories, MCP config and allowed tools of the config's claude agent to the bot's own", () => {
  const agent = {
    cwd: "/home/me/search",
    pluginDirs: ["/home/me/app/plugin"],
    mcpConfig: ["/home/me/search/.mcp.json"],
    allowedTools: ["Read", "mcp__jobs"],
  };
  expect(newSession({ ...session, agent })).toBe(
    [
      "claude --model sonnet --effort low",
      `--mcp-config ${appFile("config/mcp.json")} /home/me/search/.mcp.json --strict-mcp-config`,
      "--plugin-dir /home/me/app/plugin",
      "--allowedTools Read,mcp__jobs,mcp__stelis__sendMessage,mcp__stelis__getMessage,mcp__stelis__getMessages,mcp__stelis__listChannels,mcp__stelis__joinChannel,mcp__stelis__leaveChannel,mcp__stelis__openThread,mcp__stelis__forwardMessages,mcp__stelis__setThreadStatus,mcp__stelis__setSubscription,mcp__stelis__finishStage,mcp__stelis__answerStage,mcp__stelis__skipStage,mcp__stelis__writeProfile,mcp__stelis__listTriggers,mcp__stelis__setTrigger,mcp__stelis__removeTrigger,mcp__stelis__ReadNotes --permission-mode dontAsk",
      `--settings ${appFile(".claude/bot-hooks.json")}`,
      "--session-id run-2",
      `'What'\\''s in the notes?'`,
    ].join(" "),
  );
  expect(notes.agent).toBe("claude");
});

test("a resumed session continues the earlier one with the tools allowed for its folder", () => {
  expect(newSession({ ...session, resume: "run-1", cwd: "/tmp/channel" })).toBe(
    [
      "claude --model sonnet --effort low",
      `--mcp-config ${appFile("config/mcp.json")} --strict-mcp-config`,
      "--allowedTools 'Bash(git:*),mcp__stelis__sendMessage,mcp__stelis__getMessage,mcp__stelis__getMessages,mcp__stelis__listChannels,mcp__stelis__joinChannel,mcp__stelis__leaveChannel,mcp__stelis__openThread,mcp__stelis__forwardMessages,mcp__stelis__setThreadStatus,mcp__stelis__setSubscription,mcp__stelis__finishStage,mcp__stelis__answerStage,mcp__stelis__skipStage,mcp__stelis__writeProfile,mcp__stelis__listTriggers,mcp__stelis__setTrigger,mcp__stelis__removeTrigger,mcp__stelis__ReadNotes' --permission-mode dontAsk",
      `--settings ${appFile(".claude/bot-hooks.json")}`,
      "--resume run-1",
      `'What'\\''s in the notes?'`,
    ].join(" "),
  );
});

test("the session of a workflow stage, which has no channel, starts claude the same way", () => {
  const stage: BotSession = {
    prompt: session.prompt,
    runId: session.runId,
    mcpTools: notes.mcpTools,
  };
  expect(newSession(stage)).toBe(newSession(session));
  expect(newSession(stage)).toContain(
    "mcp__stelis__finishStage,mcp__stelis__answerStage",
  );
});

test("every MCP config goes to --mcp-config, a relative one from the app's root and an absolute one as it is", () => {
  const several = notesBot({
    mcpConfig: [".mcp.json", "/home/me/notes/.mcp.json"],
  });
  const command = (
    several.newSession as Exclude<typeof several.newSession, string>
  )(session, several.config);
  expect(command).toContain(
    `--mcp-config ${appFile(".mcp.json")} /home/me/notes/.mcp.json --strict-mcp-config`,
  );
});

test("every plugin goes to --plugin-dir, a relative one from the app's root", () => {
  const withPlugins = notesBot({
    pluginDirs: ["plugin", "/home/me/skills"],
  });
  const command = (
    withPlugins.newSession as Exclude<typeof withPlugins.newSession, string>
  )(session, withPlugins.config);
  expect(command).toContain(
    `--strict-mcp-config --plugin-dir ${appFile("plugin")} --plugin-dir /home/me/skills --allowedTools`,
  );
});

test("a session allows a tool whose name has a dot under the name Claude Code gives it", () => {
  const Query = command("catalogue.Query", z.object({}));
  const started = newSession({ ...session, mcpTools: [Query] });

  expect(started).toContain("mcp__stelis__catalogue_Query");
  expect(started).not.toContain("mcp__stelis__catalogue.Query");
});

test("the MCP servers of the session's folder come after every other config, with their tools allowed", () => {
  const folderMcp = {
    config: '{"mcpServers":{"playwright":{}}}',
    allowedTools: ["mcp__playwright"],
  };
  const agent = { mcpConfig: ["/home/me/.mcp.json"], allowedTools: ["Read"] };
  const started = newSession({ ...session, agent, folderMcp });

  expect(started).toContain(
    `--mcp-config ${appFile("config/mcp.json")} /home/me/.mcp.json '{"mcpServers":{"playwright":{}}}' --strict-mcp-config`,
  );
  expect(started).toContain(
    "--allowedTools Read,mcp__playwright,mcp__stelis__sendMessage,",
  );
});

test("a session starts and reopens with the agent's command for its folder, in the template's permission mode", () => {
  const boxed = notesBot({ permissionMode: "bypassPermissions" });
  if (
    typeof boxed.newSession === "string" ||
    typeof boxed.reopenTerminal !== "function"
  ) {
    throw new Error("A Claude bot builds its commands from its session.");
  }
  const inBox: BotSession = {
    ...session,
    cwd: "/team/notes",
    agent: { command: ({ cwd }) => `box run ${cwd} claude` },
  };

  const started = boxed.newSession(inBox, boxed.config);
  expect(started).toMatch(/^box run \/team\/notes claude --model sonnet /);
  expect(started).toContain("--permission-mode bypassPermissions");
  expect(boxed.reopenTerminal(inBox, boxed.config)).toBe(
    "box run /team/notes claude --model sonnet --effort low --resume run-2",
  );
});

test("the template's instructions come before the bot's profile", () => {
  expect(notes.instructions).toMatch(
    /^You keep the notes\.\n\nYou have no profile yet/,
  );
});
