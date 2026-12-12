import { afterEach, expect, test, vi } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type PendingCommand,
} from "../../eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { createLogGetState } from "../../eventsourcing/services/get-state.js";
import { Queries } from "../../eventsourcing/services/queries.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import type { ClaudeAgentConfig } from "../../config/definitions/agents.js";
import {
  CreateBot,
  CreateChannel,
  ListBotTemplates,
  SendChannelMessage,
  stelisCommands,
  stelisQueries,
  UpdateBot,
} from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  BotCreated,
  RunStarted,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  defineBotTemplate,
  type BotTemplateSpec,
} from "../definitions/bot-template.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatQueryHandlers } from "../handlers/chat-queries.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
import { BotSessionHost } from "../services/bot-session-host.js";
import { ChannelBoard } from "../services/channel-board.js";
import { ChatService } from "../services/chat-service.js";
import { BotRegistry } from "../services/bot-registry.js";

const FOLDERS = ["/work/nesto", "/work/other", "/work/agent"];

const stops: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
});

const claude = (folder?: BotTemplateSpec["folder"]): BotTemplateSpec<{}> => ({
  name: "claude",
  configurable: {},
  agent: "claude",
  newSession: ({ prompt, resume }) =>
    `claude ${resume === undefined ? "new" : `resume ${resume}`} ${prompt}`,
  ...(folder === undefined ? {} : { folder }),
});

async function startChat({
  templates = [claude()],
  agent = {},
}: {
  templates?: BotTemplateSpec<{}>[];
  agent?: ClaudeAgentConfig;
} = {}) {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });
  const directoryExists = (path: string) => FOLDERS.includes(path);
  const agents = { claude: agent };
  const bots = new BotRegistry({
    log,
    templates: templates.map((template) => defineBotTemplate(template)),
    agents,
    directoryExists,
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
    bots,
    channels: board,
    runBoard: { get: () => undefined, all: () => [] },
    sessionLog: {
      started: async ({ runId, tags }) => {
        await log.append(
          RunStarted.create({
            runId,
            runType: BOT_SESSION_RUN_TYPE,
            tags: { ...tags },
          }),
          { origin: "test", runId },
        );
      },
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
    bots,
    sessions: host,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  const handlers = [...channelHandlers, ...chatQueryHandlers(() => chats)];
  const router = new ReactionRouter({
    log,
    handlers,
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
  const queries = new Queries({
    queries: buildQueryRegistry(stelisQueries),
    handlers,
    getState: createLogGetState(log),
  });

  const send = async (pending: PendingCommand) => {
    const [command] = await log.append(pending, { origin: "test" });
    return router.awaitCommand(command!, AbortSignal.timeout(5_000));
  };
  const created = async () => {
    const all = [];
    for await (const event of log.read({ types: [BotCreated.name] })) {
      all.push(event.payload);
    }
    return all;
  };
  const settled = (count: number) =>
    vi.waitFor(() => {
      expect(processes.specs).toHaveLength(count);
      expect(processes.processes.every(({ running }) => !running)).toBe(true);
    });
  return { send, queries, created, processes, settled, bots };
}

test("a bot made with a folder runs its sessions there, in its direct message and in a channel", async () => {
  const chat = await startChat();

  const made = await chat.send(
    CreateBot.create({
      name: "nesto",
      template: "claude",
      folder: "/work/nesto",
    }),
  );
  const { id, folder } = made.result as { id: string; folder: string };
  expect(folder).toBe("/work/nesto");
  await chat.settled(1);
  const opened = await chat.send(
    CreateChannel.create({
      name: "planning",
      bots: [{ bot: id, notify: "all" }],
    }),
  );
  const { channelId } = opened.result as { channelId: string };
  await chat.send(SendChannelMessage.create({ channelId, content: "plan it" }));
  await chat.settled(2);

  expect(chat.processes.specs.map(({ cwd }) => cwd)).toEqual([
    "/work/nesto",
    "/work/nesto",
  ]);
  expect(chat.processes.specs[1]!.command).toContain("plan it");
});

test.each([
  [
    "a path that is not absolute",
    "work/nesto",
    '"work/nesto" is not an absolute path',
  ],
  [
    "a folder that does not exist",
    "/work/missing",
    'There is no folder at "/work/missing".',
  ],
])("CreateBot with %s is refused and makes no bot", async (_, folder, why) => {
  const chat = await startChat();

  const made = await chat.send(
    CreateBot.create({ name: "nesto", template: "claude", folder }),
  );

  expect(made).toMatchObject({ status: "rejected" });
  expect((made as { reason: string }).reason).toContain(why);
  expect(await chat.created()).toEqual([]);
  await expect(
    chat.bots.create(
      { name: "nesto", template: "claude", folder },
      {
        emit: async () => {
          throw new Error("nothing is emitted");
        },
        getState: (() => {}) as never,
      },
    ),
  ).rejects.toMatchObject({ code: "invalid_bot_folder" });
});

test("CreateBot without a folder takes the path the template's folder function returns, and an update keeps it without calling the function", async () => {
  const folder = vi.fn(async () => "/work/nesto");
  const chat = await startChat({ templates: [claude(folder)] });

  const made = await chat.send(
    CreateBot.create({ name: "nesto", template: "claude" }),
  );
  const { id } = made.result as { id: string };

  expect(folder).toHaveBeenCalledWith(
    { id, name: "nesto", config: {} },
    { getState: expect.any(Function) },
  );
  expect(await chat.created()).toEqual([
    expect.objectContaining({ id, folder: "/work/nesto" }),
  ]);
  await chat.settled(1);
  expect(chat.processes.specs[0]).toMatchObject({ cwd: "/work/nesto" });

  expect(
    await chat.send(
      UpdateBot.create({
        id,
        name: "renamed",
        template: "claude",
        folder: "/work/nesto",
        version: 1,
      }),
    ),
  ).toMatchObject({ status: "done" });
  expect(folder).toHaveBeenCalledTimes(1);
});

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
  [
    "returns nothing, and the agent has no cwd",
    async () => undefined,
    "Choose a folder for the bot to work in",
  ],
])(
  "CreateBot without a folder fails with the reason when the template's folder function %s",
  async (_, folder, why) => {
    const chat = await startChat({ templates: [claude(folder)] });

    const made = await chat.send(
      CreateBot.create({ name: "nesto", template: "claude" }),
    );

    expect(made).toMatchObject({ status: "rejected" });
    expect((made as { reason: string }).reason).toContain(why);
    expect(await chat.created()).toEqual([]);
    expect(chat.processes.specs).toEqual([]);
  },
);

test("CreateBot without a folder, for a template with an agent, no folder function and no agent cwd, is refused and asks for a folder", async () => {
  const chat = await startChat();

  const made = await chat.send(
    CreateBot.create({ name: "nesto", template: "claude" }),
  );

  expect(made).toMatchObject({
    status: "rejected",
    reason:
      "Choose a folder for the bot to work in: agents.claude in the config has no cwd.",
  });
  expect(await chat.created()).toEqual([]);
});

test("a bot without a folder runs in the cwd of its agent", async () => {
  const chat = await startChat({ agent: { cwd: "/work/agent" } });

  const made = await chat.send(
    CreateBot.create({ name: "nesto", template: "claude" }),
  );

  expect(made).toMatchObject({ status: "done" });
  expect(await chat.created()).toEqual([
    expect.not.objectContaining({ folder: expect.anything() }),
  ]);
  await chat.settled(1);
  expect(chat.processes.specs[0]).toMatchObject({ cwd: "/work/agent" });
});

test("UpdateBot with another folder runs the bot's next session in a channel there, as a new conversation", async () => {
  const chat = await startChat();
  const made = await chat.send(
    CreateBot.create({
      name: "nesto",
      template: "claude",
      folder: "/work/nesto",
    }),
  );
  const { id } = made.result as { id: string };
  await chat.settled(1);
  const opened = await chat.send(
    CreateChannel.create({
      name: "planning",
      bots: [{ bot: id, notify: "all" }],
    }),
  );
  const { channelId } = opened.result as { channelId: string };
  await chat.send(SendChannelMessage.create({ channelId, content: "one" }));
  await chat.settled(2);
  await chat.send(SendChannelMessage.create({ channelId, content: "two" }));
  await chat.settled(3);
  expect(chat.processes.specs[2]!.command).toMatch(/^claude resume /);

  expect(
    await chat.send(
      UpdateBot.create({
        id,
        name: "nesto",
        template: "claude",
        folder: "/work/other",
        version: 1,
      }),
    ),
  ).toMatchObject({ status: "done" });
  await chat.send(SendChannelMessage.create({ channelId, content: "three" }));
  await chat.settled(4);

  expect(chat.processes.specs[3]).toMatchObject({ cwd: "/work/other" });
  expect(chat.processes.specs[3]!.command).toMatch(/^claude new /);
});

test("ListBotTemplates says whether a template's bots need a folder, and nothing for a template without an agent or with its own folder", async () => {
  const plain = {
    name: "plain",
    configurable: {},
    newSession: "true",
  };
  const made = {
    ...claude(async () => "/work/nesto"),
    name: "made",
  };
  const without = await startChat({ templates: [claude(), made, plain] });
  const withCwd = await startChat({
    templates: [claude()],
    agent: { cwd: "/work/agent" },
  });

  const listed = async (chat: typeof without) =>
    (
      (await chat.queries.query(ListBotTemplates.create({}))) as {
        templates: { name: string; folder?: string }[];
      }
    ).templates.map(({ name, folder }) => ({ name, folder }));

  expect(await listed(without)).toEqual([
    { name: "claude", folder: "required" },
    { name: "made", folder: undefined },
    { name: "plain", folder: undefined },
  ]);
  expect(await listed(withCwd)).toEqual([
    { name: "claude", folder: "optional" },
  ]);
});
