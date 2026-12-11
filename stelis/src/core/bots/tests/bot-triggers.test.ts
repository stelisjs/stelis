import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import {
  testApp,
  type FakeBot,
  type FakeBotSession,
  type TestApp,
} from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { definePlugin } from "../../config/definitions/plugin.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { command } from "../../eventsourcing/definitions/command.js";
import type { BotToolResult } from "../../eventsourcing/services/send-command.js";
import { defineHandler } from "../../runs/definitions/reaction.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatProjection } from "../projections/chat-projection.js";
import {
  CreateBot,
  ListBotTriggers,
  RemoveBotTrigger,
  SendChannelMessage,
  UpdateBot,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  BotTriggerPaused,
  ChannelSystemMessagePosted,
} from "../../system/events/stelis-events.js";

const EntrySaved = event(
  "database.EntrySaved",
  z.object({ table: z.string(), entryId: z.string() }),
);
const SaveEntry = command(
  "database.SaveEntry",
  z.object({ table: z.string(), entryId: z.string() }),
);
const database = definePlugin({
  name: "database",
  events: { EntrySaved },
  commands: { SaveEntry },
  handlers: [
    defineHandler({
      trigger: SaveEntry,
      handler: async ({ payload }, ctx) => {
        await ctx.emit(EntrySaved.create(payload));
      },
    }),
  ],
  mcp: { tools: [SaveEntry] },
  botTriggers: [
    {
      event: EntrySaved,
      description:
        "An entry was saved to a table. Find the entries saved since a time with `saved_at`.",
    },
  ],
});
const Noted = event("Noted", z.object({ text: z.string() }));

const config = {
  api: local({ db: "postgres://unused" }),
  plugins: [database],
  events: { Noted },
  commands: {},
  handlers: [...channelHandlers],
  botTriggers: [{ event: Noted, description: "A note was written." }],
  botTemplates: [
    { name: "claude", configurable: {}, newSession: () => "claude" },
  ],
  seedData: [
    BotCreated.create({
      id: "scout",
      name: "Scout",
      template: "claude",
      config: {},
      plugins: ["database"],
    }),
  ],
};

const SECOND = 1_000;
const scripts = new Map<string, FakeBot>();
let woken: { bot: string; messages: string[] }[];
let app: TestApp;

beforeEach(async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
  vi.setSystemTime(new Date("2026-12-11T09:00:00.000Z"));
  woken = [];
  app = await testApp(config, {
    bots: new Proxy({} as Record<string, FakeBot>, {
      get: (_, bot: string) => async (session: FakeBotSession) => {
        woken.push({
          bot,
          messages: session.messages.map((message) => message.content),
        });
        await scripts.get(bot)?.(session);
      },
    }),
  });
});

afterEach(async () => {
  scripts.clear();
  await app.stop();
  vi.useRealTimers();
});

async function makeBot(name: string, plugins = ["database"]) {
  const { result } = await app.send(
    CreateBot.create({ name, template: "claude", plugins }),
  );
  await app.settled();
  return (result as { id: string }).id;
}

async function inSession<T>(
  bot: string,
  play: (session: FakeBotSession) => Promise<T>,
): Promise<T> {
  let played: T | undefined;
  scripts.set(bot, async (session) => {
    played = await play(session);
  });
  await app.send(SendChannelMessage.create({ bot, content: "Go." }));
  await app.settled();
  scripts.delete(bot);
  return played as T;
}

const setTrigger = (bot: string, input: Record<string, unknown>) =>
  inSession(bot, (session) => session.trigger("setTrigger", input));

const keepCompaniesInStep = {
  name: "companies",
  on: { event: EntrySaved.name, where: { table: "companies" } },
  message: "Add the jobs at each new company to the jobs table.",
};

async function save(table: string, entryId: string) {
  await app.send(SaveEntry.create({ table, entryId }));
}

async function wait(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await app.settled();
}

const told = (bot: string) =>
  app.log
    .filter((entry) => ChannelSystemMessagePosted.is(entry))
    .filter(
      (entry) =>
        app.state(chatProjection).direct[bot] === entry.payload.channelId,
    )
    .map((entry) => ({
      content: entry.payload.content,
      mentions: entry.payload.mentions,
    }))
    .filter(({ content }) => !content.startsWith("You were just created"));

const wokenBy = (bot: string, text: string) =>
  woken.filter(
    (session) =>
      session.bot === bot &&
      session.messages.some((message) => message.startsWith(text)),
  );

test("matching events post one message after the quiet time, and its session starts", async () => {
  const hunter = await makeBot("Hunter");
  expect(await setTrigger(hunter, keepCompaniesInStep)).toMatchObject({
    status: "done",
  });

  await save("jobs", "j1");
  const first = new Date().toISOString();
  await save("companies", "c1");
  await wait(10 * SECOND);
  await save("companies", "c2");
  await wait(29 * SECOND);
  expect(told(hunter)).toEqual([]);

  await wait(2 * SECOND);
  expect(told(hunter)).toEqual([
    {
      content: `Add the jobs at each new company to the jobs table.\n\ndatabase.EntrySaved (table: companies) happened since ${first}.`,
      mentions: [hunter],
    },
  ]);
  expect(wokenBy(hunter, "Add the jobs")).toHaveLength(1);
});

test("a seeded bot sets its triggers as a bot made in the chat does", async () => {
  expect(await setTrigger("scout", keepCompaniesInStep)).toMatchObject({
    status: "done",
  });

  await save("companies", "c1");
  await wait(31 * SECOND);

  expect(wokenBy("scout", "Add the jobs")).toHaveLength(1);
});

test("events that match nothing post nothing", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);

  await save("jobs", "j1");
  await app.emit(Noted.create({ text: "companies" }));
  await wait(60 * SECOND);

  expect(told(hunter)).toEqual([]);
});

test("a burst posts one message, and a later event a second with its own time", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);

  for (const id of ["c1", "c2", "c3"]) {
    await save("companies", id);
  }
  await wait(31 * SECOND);
  await wait(60 * SECOND);
  const later = new Date().toISOString();
  await save("companies", "c4");
  await wait(31 * SECOND);

  const messages = told(hunter);
  expect(messages).toHaveLength(2);
  expect(messages[1]!.content).toContain(`happened since ${later}.`);
});

test("events that never leave the quiet time free post once the first is ten quiet times old", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, { ...keepCompaniesInStep, quiet: 10 });
  const first = new Date().toISOString();

  for (let i = 0; i < 20; i++) {
    expect(told(hunter)).toEqual([]);
    await save("companies", `c${i}`);
    if (i < 19) {
      await wait(5 * SECOND);
    }
  }
  await wait(6 * SECOND);

  expect(told(hunter).map(({ content }) => content)).toEqual([
    expect.stringContaining(`happened since ${first}.`),
  ]);
});

test("an event the bot's own tool call caused does not wake it, and still wakes another bot", async () => {
  const hunter = await makeBot("Hunter");
  const scout = await makeBot("Scout");
  await setTrigger(hunter, keepCompaniesInStep);
  await setTrigger(scout, keepCompaniesInStep);

  expect(
    await inSession(hunter, (session) =>
      session.tool(SaveEntry, { table: "companies", entryId: "c1" }),
    ),
  ).toMatchObject({ status: "done" });
  await wait(31 * SECOND);

  expect(told(hunter)).toEqual([]);
  expect(told(scout)).toHaveLength(1);
});

test("a trigger that fires more than ten times in an hour is paused until it is set again", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);

  for (let i = 0; i < 11; i++) {
    await save("companies", `c${i}`);
    await wait(31 * SECOND);
  }
  expect(told(hunter)).toHaveLength(12);
  expect(told(hunter).at(-1)).toEqual({
    content:
      'The trigger "companies" fired more than 10 times in an hour, so it is paused and posts nothing. Setting it again resumes it.',
    mentions: [],
  });
  expect(app.log.filter((entry) => BotTriggerPaused.is(entry))).toHaveLength(1);

  await save("companies", "c11");
  await wait(31 * SECOND);
  expect(told(hunter)).toHaveLength(12);
  const listed = await inSession(hunter, (session) =>
    session.trigger("listTriggers"),
  );
  expect(resultOf(listed).triggers).toEqual([
    { ...keepCompaniesInStep, paused: true },
  ]);
  expect(app.state(chatProjection).instances[hunter]!.triggers).toEqual([
    { ...keepCompaniesInStep, paused: true },
  ]);

  await setTrigger(hunter, keepCompaniesInStep);
  await save("companies", "c12");
  await wait(31 * SECOND);
  expect(told(hunter)).toHaveLength(13);
  expect(app.state(chatProjection).instances[hunter]!.triggers).toEqual([
    keepCompaniesInStep,
  ]);
});

test("a schedule posts its message at each tick and starts the bot's session", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, {
    name: "feed",
    on: { schedule: "*/5 * * * *" },
    message: "Post the new jobs to the feed.",
  });

  await wait(10 * 60 * SECOND);

  expect(told(hunter)).toEqual([
    { content: "Post the new jobs to the feed.", mentions: [hunter] },
    { content: "Post the new jobs to the feed.", mentions: [hunter] },
  ]);
  expect(wokenBy(hunter, "Post the new jobs")).toHaveLength(2);
});

test("setTrigger refuses what the bot may not send and says what it may", async () => {
  const hunter = await makeBot("Hunter");
  const refusal = async (on: Record<string, unknown>) =>
    await setTrigger(hunter, { name: "x", on, message: "Look." });

  expect(await refusal({ event: "billing.Paid" })).toMatchObject({
    status: "rejected",
    reason:
      'You may not set a trigger on "billing.Paid". The events you may use are: Noted, database.EntrySaved; or set a schedule.',
  });
  expect(
    await refusal({ event: EntrySaved.name, where: { tabel: "companies" } }),
  ).toMatchObject({
    status: "rejected",
    reason:
      '"database.EntrySaved" has no field "tabel". Its fields are: table, entryId.',
  });
  expect(await refusal({ schedule: "every morning" })).toMatchObject({
    status: "rejected",
    reason: expect.stringMatching(
      /^"every morning" is not a schedule: .* Send a cron expression of five fields, minute hour day-of-month month day-of-week, such as "0 9 \* \* 1-5"\.$/,
    ),
  });
  expect(app.state(chatProjection).instances[hunter]!.triggers).toEqual([]);
});

test("setting a name again replaces the trigger, and a removed trigger fires no more", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);
  await setTrigger(hunter, {
    ...keepCompaniesInStep,
    on: { event: EntrySaved.name, where: { table: "jobs" } },
  });

  await save("companies", "c1");
  await save("jobs", "j1");
  await wait(31 * SECOND);
  expect(told(hunter).map(({ content }) => content)).toEqual([
    expect.stringContaining("database.EntrySaved (table: jobs)"),
  ]);

  expect(
    await inSession(hunter, (session) =>
      session.trigger("removeTrigger", { name: "companies" }),
    ),
  ).toMatchObject({ status: "done" });
  await save("jobs", "j2");
  await wait(31 * SECOND);
  expect(told(hunter)).toHaveLength(1);
  expect(app.state(chatProjection).instances[hunter]!.triggers).toEqual([]);

  expect(
    await inSession(hunter, (session) =>
      session.trigger("removeTrigger", { name: "companies" }),
    ),
  ).toMatchObject({
    status: "rejected",
    reason: 'There is no trigger "companies"; none is set.',
  });
});

test("listTriggers gives the events of the app and of the bot's plugins, and the bot's triggers", async () => {
  const hunter = await makeBot("Hunter");
  const critic = await makeBot("Critic", []);
  await setTrigger(hunter, keepCompaniesInStep);

  const forHunter = resultOf(
    await inSession(hunter, (session) => session.trigger("listTriggers")),
  );
  expect(forHunter).toEqual({
    events: [
      {
        event: "Noted",
        description: "A note was written.",
        fields: { text: { type: "string" } },
      },
      {
        event: "database.EntrySaved",
        description:
          "An entry was saved to a table. Find the entries saved since a time with `saved_at`.",
        fields: { table: { type: "string" }, entryId: { type: "string" } },
      },
    ],
    triggers: [keepCompaniesInStep],
  });
  const forCritic = resultOf(
    await inSession(critic, (session) => session.trigger("listTriggers")),
  );
  expect(forCritic.events.map(({ event }) => event)).toEqual(["Noted"]);
  expect(forCritic.triggers).toEqual([]);
});

test("a trigger on an event of a plugin the bot no longer uses does not fire", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);
  const { version } = app.state(chatProjection).instances[hunter]!;
  await app.send(
    UpdateBot.create({
      id: hunter,
      name: "Hunter",
      template: "claude",
      plugins: [],
      version,
    }),
  );

  await save("companies", "c1");
  await wait(31 * SECOND);

  expect(told(hunter)).toEqual([]);
});

test("stelis.RemoveBotTrigger removes a trigger without the bot", async () => {
  const hunter = await makeBot("Hunter");
  await setTrigger(hunter, keepCompaniesInStep);

  expect(
    await app.send(RemoveBotTrigger.create({ bot: hunter, name: "companies" })),
  ).toMatchObject({ status: "done" });
  await save("companies", "c1");
  await wait(31 * SECOND);

  expect(told(hunter)).toEqual([]);
  expect(
    await app.query(ListBotTriggers.create({ bot: hunter })),
  ).toMatchObject({ triggers: [] });
});

function resultOf(outcome: BotToolResult) {
  return (outcome as { result: unknown }).result as {
    events: { event: string; description: string; fields: unknown }[];
    triggers: unknown[];
  };
}
