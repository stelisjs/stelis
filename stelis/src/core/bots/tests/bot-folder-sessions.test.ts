import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  testApp,
  type FakeBot,
  type TestApp,
} from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import type { BotSession } from "../definitions/bot.js";
import type { BotInstance } from "../services/bot-registry.js";
import {
  CreateBot,
  CreateChannel,
  SendChannelMessage,
  UpdateBot,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  RunFailed,
  RunStarted,
} from "../../system/events/stelis-events.js";

const sessions: BotSession[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  agents: { claude: {} },
  botTemplates: [
    {
      name: "claude",
      configurable: {},
      agent: "claude" as const,
      newSession: (session: BotSession) => {
        sessions.push(session);
        return "claude";
      },
    },
  ],
  seedData: [
    BotCreated.create({
      id: "homeless",
      name: "Homeless",
      template: "claude",
      config: {},
    }),
  ],
};

let app: TestApp;
let first: string;
let second: string;

beforeEach(async () => {
  first = await mkdtemp(join(tmpdir(), "stelis-bot-folder-"));
  second = await mkdtemp(join(tmpdir(), "stelis-bot-folder-"));
  app = await testApp(config, {
    bots: new Proxy({} as Record<string, FakeBot>, {
      get: () => async () => {},
    }),
  });
});

afterEach(async () => {
  sessions.length = 0;
  await app.stop();
  await rm(first, { recursive: true, force: true });
  await rm(second, { recursive: true, force: true });
});

async function made(folder: string): Promise<BotInstance> {
  const outcome = await app.send(
    CreateBot.create({ name: "Scout", template: "claude", folder }),
  );
  expect(outcome.status).toBe("done");
  await app.settled();
  return outcome.result as BotInstance;
}

async function channelOf(bot: string): Promise<string> {
  const outcome = await app.send(
    CreateChannel.create({ name: "Jobs", bots: [{ bot, notify: "all" }] }),
  );
  return (outcome.result as { channelId: string }).channelId;
}

async function say(channelId: string, content: string): Promise<void> {
  await app.send(SendChannelMessage.create({ channelId, content }));
  await app.settled();
}

const startedIn = () =>
  app.log
    .filter((entry) => RunStarted.is(entry))
    .map(({ payload }) => [payload.tags["channelId"], payload.tags["cwd"]]);

test("a bot made with a folder runs its sessions there, in its direct message and in a channel", async () => {
  const bot = await made(first);
  await app.send(SendChannelMessage.create({ bot: bot.id, content: "Hi." }));
  await app.settled();
  const direct = app.log.find((entry) => RunStarted.is(entry))!.payload.tags[
    "channelId"
  ];
  const channelId = await channelOf(bot.id);
  await say(channelId, "Look for jobs.");

  expect(startedIn()).toEqual([
    [direct, first],
    [direct, first],
    [channelId, first],
  ]);
  expect(app.sessions.specs.map(({ cwd }) => cwd)).toEqual([
    first,
    first,
    first,
  ]);
});

test("a bot given another folder runs its next session in a channel there, as a new conversation", async () => {
  const bot = await made(first);
  const channelId = await channelOf(bot.id);
  await say(channelId, "One.");
  await say(channelId, "Two.");
  const before = sessions.filter((session) => session.channelId === channelId);
  expect(before.map(({ cwd, resume }) => [cwd, resume])).toEqual([
    [first, undefined],
    [first, before[0]!.runId],
  ]);

  const updated = await app.send(
    UpdateBot.create({
      id: bot.id,
      name: bot.name,
      template: "claude",
      folder: second,
      version: bot.version,
    }),
  );
  expect(updated.status).toBe("done");
  await say(channelId, "Three.");
  await say(channelId, "Four.");

  const after = sessions
    .filter((session) => session.channelId === channelId)
    .slice(2);
  expect(after.map(({ cwd, resume }) => [cwd, resume])).toEqual([
    [second, undefined],
    [second, after[0]!.runId],
  ]);
});

test("a bot with no folder, whose agent has no directory, fails its session and says why", async () => {
  await app.send(
    SendChannelMessage.create({ bot: "homeless", content: "Hello?" }),
  );
  await app.settled();

  expect(app.sessions.specs).toEqual([]);
  expect(
    app.log.find((entry) => RunFailed.is(entry))?.payload.data["reason"],
  ).toBe(
    'The session could not be prepared: Bot "homeless" has no folder to work in, and agents.claude has no cwd.',
  );
});
