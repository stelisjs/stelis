import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  channelHandlers,
  CreateDynamicBot,
  defineHandler,
  defineProcessManager,
  DynamicBotUpdated,
  ListDynamicBotTemplates,
  local,
  ReadPluginOptions,
  RunFailed,
  SendChannelMessage,
  SetChannelDirectory,
  UpdateDynamicBot,
  type BotSession,
  type DynamicBotInstance,
  type StelisConfig,
} from "stelisjs";
import { defineBot, defineBotTemplate } from "stelisjs/bots/claude";
import {
  command,
  type SessionEffort,
  type SessionModel,
} from "stelisjs/events";
import {
  testApp,
  type FakeBot,
  type FakeBotSession,
  type TestApp,
} from "stelisjs/testing";

const ReadNotes = command("ReadNotes", z.object({}));

const files = {
  mcpConfig: "config/mcp.json",
  pluginDirs: ["plugin"],
  allowedTools: ["Read"],
};

const claudeAgent = {
  cwd: "/home/me/notes",
  pluginDirs: ["/home/me/app/plugin"],
  mcpConfig: ["/home/me/notes/.mcp.json"],
  allowedTools: ["WebSearch"],
};

const config = (
  template: NonNullable<StelisConfig["dynamicBotTemplates"]>[number],
): StelisConfig => ({
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: { ReadNotes },
  handlers: [
    ...channelHandlers,
    defineHandler({ trigger: ReadNotes, handler: async () => {} }),
  ],
  mcp: { tools: [ReadNotes] },
  agents: { claude: claudeAgent },
  dynamicBotTemplates: [template],
});

const claude = defineBotTemplate({
  name: "claude",
  tools: [ReadNotes.name],
  prompt: "Help the user with their requests.",
  ...files,
});

const fakes: Record<string, FakeBot> = {};
const sessions: FakeBotSession[] = [];
let app: TestApp;
let greeting: { runId: string; command: string };

beforeEach(async () => {
  app = await testApp(config(claude), { bots: fakes });
});

afterEach(async () => {
  await app.stop();
  sessions.length = 0;
  for (const id of Object.keys(fakes)) {
    delete fakes[id];
  }
});

async function makeBot(
  model: SessionModel,
  effort: SessionEffort,
  prompt: string,
): Promise<DynamicBotInstance> {
  const created = await app.send(
    CreateDynamicBot.create({
      name: "Scout",
      template: "claude",
      config: { model, effort },
      prompt,
    }),
  );
  const bot = created.result as DynamicBotInstance;
  await app.settled();
  const greeted = app.sessions.processes.at(-1)!;
  greeting = { runId: greeted.spec.label, command: greeted.spec.command };
  greeted.exit(0);
  await app.settled();
  fakes[bot.id] = (session) => {
    sessions.push(session);
  };
  return bot;
}

async function message(bot: string) {
  await app.send(SendChannelMessage.create({ bot, content: "any news?" }));
  await app.settled();
  return {
    session: sessions.at(-1)!,
    command: app.sessions.processes.at(-1)!.spec.command,
  };
}

function definedCommand(
  model: SessionModel,
  effort: SessionEffort,
  { prompt, runId, channelId }: FakeBotSession,
): string {
  const bot = defineBot({
    id: "scout",
    name: "Scout",
    model,
    effort,
    tools: [ReadNotes],
    instructions: "",
    ...files,
  });
  const session: BotSession = {
    prompt,
    runId,
    resume: greeting.runId,
    channelId,
    mcpTools: bot.mcpTools,
    agent: claudeAgent,
  };
  return (bot.newSession as Exclude<typeof bot.newSession, string>)(
    session,
    bot.config,
  );
}

test("a bot made in the chat runs the command line of a defineBot bot with the model, effort and instructions of the form", async () => {
  const bot = await makeBot("opus", "max", "Follow event sourcing news.");

  const { session, command } = await message(bot.id);

  expect(command).toBe(definedCommand("opus", "max", session));
  expect(greeting.command).toContain("Follow event sourcing news.");
});

test("a bot runs with the model and effort saved last in its settings", async () => {
  const bot = await makeBot("opus", "max", "Follow event sourcing news.");
  await app.send(
    UpdateDynamicBot.create({
      id: bot.id,
      name: bot.name,
      template: "claude",
      config: { model: "haiku", effort: "low" },
      prompt: "Only post finished work.",
      version: bot.version,
    }),
  );

  const { session, command } = await message(bot.id);

  expect(command).toBe(definedCommand("haiku", "low", session));
});

test("the form asks for the model and the effort and starts the instructions with the template's prompt", async () => {
  const { templates } = await app.query(ListDynamicBotTemplates.create({}));

  expect(templates).toEqual([
    {
      name: "claude",
      prompt: "Help the user with their requests.",
      configurable: expect.objectContaining({
        properties: {
          model: expect.objectContaining({
            title: "Model",
            enum: ["fable", "opus", "sonnet", "haiku"],
          }),
          effort: expect.objectContaining({
            title: "Effort",
            enum: ["low", "medium", "high", "xhigh", "max"],
          }),
        },
        required: ["model", "effort"],
      }),
    },
  ]);
});

test("the form starts with the template's model and effort when it has them", async () => {
  const preset = await testApp(
    config(
      defineBotTemplate({
        name: "claude",
        model: "sonnet",
        effort: "high",
        tools: [],
      }),
    ),
  );
  const { templates } = await preset.query(ListDynamicBotTemplates.create({}));
  await preset.stop();

  expect(templates).toMatchObject([
    {
      configurable: {
        properties: {
          model: { default: "sonnet" },
          effort: { default: "high" },
        },
      },
    },
  ]);
});

test("a bot's session gets the MCP servers of its conversation's folder as each session starts", async () => {
  const folder = await mkdtemp(join(tmpdir(), "bot-folder-"));
  const file = join(folder, ".mcp.json");
  const servers = (mcpServers: Record<string, unknown>) =>
    writeFile(file, JSON.stringify({ mcpServers }));
  try {
    const bot = await makeBot("opus", "max", "Browse the web.");
    const first = await message(bot.id);
    expect(first.command).not.toContain(file);

    await servers({ playwright: { command: "npx" } });
    await app.send(
      SetChannelDirectory.create({
        channelId: first.session.channelId,
        cwd: folder,
      }),
    );
    const second = await message(bot.id);
    expect(second.command).toContain(
      `/home/me/notes/.mcp.json ${file} --strict-mcp-config`,
    );
    expect(second.command).toContain("WebSearch,mcp__playwright,Read,");

    await servers({
      playwright: { command: "npx" },
      mail: { command: "mail" },
    });
    const third = await message(bot.id);
    expect(third.command).toContain(
      "WebSearch,mcp__playwright,mcp__mail,Read,",
    );

    await writeFile(file, "{");
    await message(bot.id);
    const failed = (await app.events()).filter((entry) => RunFailed.is(entry));
    expect(failed.at(-1)?.payload).toMatchObject({
      data: {
        reason: expect.stringContaining(`${file} is not valid JSON`),
      },
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

const servers = z
  .array(z.string())
  .default([])
  .meta({
    title: "Servers",
    "x-stelis-options": { source: "servers", label: "Servers" },
  });

test("the form asks for a template's own fields after the model and the effort, and lists what the app's source gives", async () => {
  const listed = await testApp({
    ...config(
      defineBotTemplate({
        name: "claude",
        tools: [],
        configurable: { servers },
      }),
    ),
    fieldOptions: {
      servers: async () => [
        {
          value: "playwright",
          label: "playwright",
          description: "Drives a browser",
        },
      ],
    },
  });
  const { templates } = await listed.query(ListDynamicBotTemplates.create({}));
  const options = await listed.query(
    ReadPluginOptions.create({ source: "servers" }),
  );
  await listed.stop();

  const { properties } = (
    templates as { configurable: { properties: Record<string, unknown> } }[]
  )[0]!.configurable;
  expect(Object.keys(properties)).toEqual(["model", "effort", "servers"]);
  expect(properties.servers).toMatchObject({
    type: "array",
    items: { type: "string" },
    default: [],
    "x-stelis-options": { source: "servers" },
  });
  expect(options).toEqual({
    options: [
      {
        value: "playwright",
        label: "playwright",
        description: "Drives a browser",
      },
    ],
  });
});

test("folder gets a new bot's fields, and a process manager each save of them", async () => {
  const folders: string[][] = [];
  const saved: unknown[] = [];
  const picked = await testApp({
    ...config(
      defineBotTemplate({
        name: "claude",
        tools: [],
        configurable: { servers },
        folder: async ({ config }) => {
          folders.push(config.servers);
          return undefined;
        },
      }),
    ),
    processManagers: {
      applyServers: defineProcessManager({
        trigger: DynamicBotUpdated,
        handler: async ({ payload }) => {
          saved.push(payload.config);
        },
      }),
    },
  });
  const make = async (fields: Record<string, unknown>) => {
    const created = await picked.send(
      CreateDynamicBot.create({
        name: "Scout",
        template: "claude",
        config: { model: "opus", effort: "max", ...fields },
      }),
    );
    return created.result as DynamicBotInstance;
  };

  const bot = await make({ servers: ["playwright"] });
  await make({});
  await picked.send(
    UpdateDynamicBot.create({
      id: bot.id,
      name: bot.name,
      template: "claude",
      config: { model: "opus", effort: "max", servers: ["mail"] },
      version: bot.version,
    }),
  );
  await picked.settled();
  await picked.stop();

  expect(folders).toEqual([["playwright"], []]);
  expect(saved).toEqual([{ model: "opus", effort: "max", servers: ["mail"] }]);
});

test.each(["model", "effort"])(
  "a template cannot have a field of its own named %s",
  (field) => {
    expect(() =>
      defineBotTemplate({
        name: "claude",
        tools: [],
        configurable: { [field]: z.string() },
      }),
    ).toThrow(`Bot "claude" configurable cannot have "${field}"`);
  },
);
