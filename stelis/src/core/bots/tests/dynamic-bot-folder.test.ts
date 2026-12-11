import { afterEach, expect, test, vi } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import {
  buildCommandRegistry,
  type PendingCommand,
} from "../../eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import {
  CreateDynamicBot,
  stelisCommands,
  UpdateDynamicBot,
} from "../../system/commands/stelis-commands.js";
import {
  DirectoryAsked,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  defineDynamicBotTemplate,
  type DynamicBotTemplateSpec,
} from "../definitions/dynamic-bot.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
import { BotSessionHost } from "../services/bot-session-host.js";
import { ChannelBoard } from "../services/channel-board.js";
import { ChatService } from "../services/chat-service.js";
import { DynamicBotRegistry } from "../services/dynamic-bot-registry.js";

const GREETING = "You were just created. Introduce yourself";
const FOLDERS = ["/work/nesto"];

const stops: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
});

async function startChat(folder?: DynamicBotTemplateSpec["folder"]) {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });
  const warnings: string[] = [];
  const directoryExists = (path: string) => FOLDERS.includes(path);
  const agents = { claude: {} };
  const bots = new DynamicBotRegistry({
    log,
    bots: [],
    templates: [
      defineDynamicBotTemplate({
        name: "claude",
        configurable: {},
        agent: "claude",
        newSession: ({ prompt }) => `claude ${prompt}`,
        ...(folder === undefined ? {} : { folder }),
      }),
    ],
  });
  await bots.start();
  stops.push(() => bots.stop());
  const board = new ChannelBoard({ log });
  await board.start();
  stops.push(() => board.stop());
  const processes = new FakeProcessHost();
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: [],
    botRegistry: bots,
    channels: board,
    runBoard: { get: () => undefined, all: () => [] },
    sessionLog: {
      started: async () => {},
      succeeded: async () => {},
      failed: async () => {},
    },
    agents,
    directoryExists,
  });
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: bots,
    sessions: host,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
    agents,
    directoryExists,
    warn: (message) => warnings.push(message),
  });
  const router = new ReactionRouter({
    log,
    handlers: channelHandlers,
    host: { chats },
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
  });
  await router.start();
  stops.push(() => router.stop());
  await host.start("http://stelis.test");
  stops.push(() => host.stop());
  await chats.start();
  stops.push(() => chats.stop());

  const send = async (pending: PendingCommand) => {
    const [command] = await log.append(pending, { origin: "test" });
    return router.awaitCommand(command!, AbortSignal.timeout(5_000));
  };
  const createBot = async () => {
    const created = await send(
      CreateDynamicBot.create({ name: "nesto", template: "claude" }),
    );
    expect(created.status).toBe("done");
    return created.result as { id: string };
  };
  const events = async () => {
    const all = [];
    for await (const event of log.read()) {
      all.push(event);
    }
    return all;
  };
  const asks = async () =>
    (await events()).filter(
      ({ type, payload }) =>
        type === "stelis.ChannelSystemMessagePosted" &&
        DirectoryAsked.safeParse((payload as { data?: unknown }).data).success,
    );
  return { send, createBot, events, asks, processes, warnings };
}

test("a template's folder is set in the new bot's direct message before the greeting, and the chat does not ask for one", async () => {
  const folder = vi.fn(async () => "/work/nesto");
  const chat = await startChat(folder);

  const { id } = await chat.createBot();

  expect(folder).toHaveBeenCalledWith(
    { id, name: "nesto", config: {} },
    { getState: expect.any(Function) },
  );
  const types = (await chat.events())
    .map(({ type }) => type)
    .filter((type) => type.startsWith("stelis.Channel"));
  expect(types).toEqual([
    "stelis.ChannelOpened",
    "stelis.ChannelDirectorySet",
    "stelis.ChannelSystemMessagePosted",
  ]);
  await vi.waitFor(() => expect(chat.processes.specs).toHaveLength(1));
  expect(chat.processes.specs[0]).toMatchObject({ cwd: "/work/nesto" });
  expect(chat.processes.specs[0]!.command).toContain(GREETING);
  expect(await chat.asks()).toEqual([]);
  expect(chat.warnings).toEqual([]);

  await chat.send(
    UpdateDynamicBot.create({
      id,
      name: "nesto",
      template: "claude",
      version: 1,
    }),
  );
  expect(folder).toHaveBeenCalledTimes(1);
});

test.each([
  ["a template without folder", undefined],
  ["a folder that returns undefined", async () => undefined],
])(
  "%s: the bot is greeted and the chat asks for a folder",
  async (_, folder) => {
    const chat = await startChat(folder);

    await chat.createBot();

    await vi.waitFor(async () => expect(await chat.asks()).toHaveLength(1));
    const posted = (await chat.events()).filter(
      ({ type }) => type === "stelis.ChannelSystemMessagePosted",
    );
    expect((posted[0]!.payload as { content: string }).content).toContain(
      GREETING,
    );
    expect(chat.processes.specs).toEqual([]);
    expect(chat.warnings).toEqual([]);
  },
);

test.each([
  [
    "throws",
    async () => {
      throw new Error("the disk is full");
    },
    "the disk is full",
  ],
  [
    "returns a relative path",
    async () => "work/nesto",
    '"work/nesto" is not an absolute path',
  ],
  [
    "returns a folder that does not exist",
    async () => "/work/missing",
    'There is no folder at "/work/missing".',
  ],
])(
  "a folder that %s: the bot is made and greeted, the chat warns and asks for a folder",
  async (_, folder, why) => {
    const chat = await startChat(folder);

    await chat.createBot();

    expect(chat.warnings).toEqual([
      expect.stringContaining(`Bot "nesto" was not given a folder: ${why}`),
    ]);
    expect(
      (await chat.events()).some(
        ({ type }) => type === "stelis.ChannelDirectorySet",
      ),
    ).toBe(false);
    await vi.waitFor(async () => expect(await chat.asks()).toHaveLength(1));
  },
);
