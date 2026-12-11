import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import {
  command,
  query,
} from "../../core/eventsourcing/definitions/command.js";
import { event } from "../../core/eventsourcing/definitions/event.js";
import { defineBotTemplate } from "../../core/bots/definitions/bot-template.js";
import { defineHandler } from "../../core/runs/definitions/reaction.js";
import {
  CreateBot,
  ExecuteCliCommand,
  SendChannelMessage,
} from "../../core/system/commands/stelis-commands.js";
import {
  BotCreated,
  RunStarted,
} from "../../core/system/events/stelis-events.js";
import { executeCliCommandHandler } from "../../core/runs/handlers/execute-cli-command.js";
import { testApp, type TestApp, type TestStep } from "../test-app.js";
import { local } from "../../core/config/definitions/api.js";
import { defineReadModel } from "../../read-model/sqlite.js";
import { definePlugin } from "../../core/config/definitions/plugin.js";

const Plan = command("Plan", z.object({ topic: z.string() }));
const Ask = command("Ask", z.object({ question: z.string() }));
const Answer = command("Answer", z.object({ text: z.string() }));
const Finish = command("Finish", z.object({ runId: z.string() }));
const Planned = event("Planned", z.object({ plan: z.string() }));
const Answered = event("Answered", z.object({ text: z.string() }));

const config = {
  api: local({ db: "postgres://unused" }),
  events: { Planned, Answered },
  mcp: { tools: [Answer] },
  commands: { Plan, Ask, Answer, Finish },
  handlers: [
    executeCliCommandHandler,
    defineHandler({
      trigger: Plan,
      handler: async ({ payload }, { sendCommand, emit }) => {
        const ran = await sendCommand(
          ExecuteCliCommand.create({ command: `plan ${payload.topic}` }),
        );
        if (ran.status !== "done") {
          throw new Error(ran.reason);
        }
        const { exitCode, output } = ran.result!;
        if (exitCode === 0) {
          await emit(Planned.create({ plan: output }));
        }
      },
    }),
    defineHandler({
      trigger: Ask,
      handler: async ({ payload }, { sendCommand }) => {
        if (!payload.question) {
          throw new Error("Ask something.");
        }
        await sendCommand(
          SendChannelMessage.create({
            bot: "helper",
            content: payload.question,
          }),
        );
      },
    }),
    defineHandler({
      trigger: Answer,
      handler: async ({ payload }, { emit }) => {
        await emit(Answered.create(payload));
      },
    }),
    defineHandler({
      trigger: Finish,
      handler: async ({ payload }, { runs }) => {
        await runs.succeed(payload.runId);
      },
    }),
  ],
  botTemplates: [
    defineBotTemplate({
      name: "helper",
      configurable: {},
      newSession: "helper",
      mcpTools: [Answer],
    }),
  ],
  seedData: [
    BotCreated.create({
      id: "helper",
      name: "Helper",
      template: "helper",
      config: {},
    }),
  ],
};

let app: TestApp;

afterEach(async () => {
  await app.stop();
});

const types = async () => (await app.events()).map((entry) => entry.type);

test("a CLI command answers with the output `steps` returns, or fails with what it throws", async () => {
  app = await testApp(config, {
    steps: ({ command }) => {
      if (command === "plan nothing") {
        throw new Error("nothing to plan");
      }
      return { output: command };
    },
  });
  expect(await app.send(Plan.create({ topic: "lunch" }))).toMatchObject({
    status: "done",
  });
  expect(
    (await app.events()).find((entry) => Planned.is(entry))?.payload,
  ).toEqual({
    plan: "plan lunch",
  });
  expect(await app.send(Plan.create({ topic: "nothing" }))).toMatchObject({
    status: "failed",
    reason: expect.stringContaining("nothing to plan"),
  });
});

test("`steps` sees each step with its handler, its command, its directory and the tags of its run", async () => {
  const seen: TestStep[] = [];
  app = await testApp(config, {
    steps: (step) => {
      seen.push(step);
      return {};
    },
  });

  await app.send(
    ExecuteCliCommand.create({
      command: "pnpm lint",
      cwd: "/work",
      tags: { issueNum: 7 },
    }),
  );

  expect(seen).toEqual([
    {
      runId: "step-1",
      commandId: expect.any(String),
      handler: ExecuteCliCommand.name,
      command: "pnpm lint",
      tags: { issueNum: 7 },
      cwd: "/work",
    },
  ]);
});

test("a handler completes another handler's step that is still running", async () => {
  app = await testApp(config, { steps: () => new Promise(() => {}) });
  const planning = app.send(Plan.create({ topic: "dinner" }));
  const runId = await vi.waitFor(async () => {
    for (const entry of await app.events()) {
      if (RunStarted.is(entry)) {
        return entry.payload.runId;
      }
    }
    throw new Error("No step has started.");
  });

  await app.send(Finish.create({ runId }));

  expect(await planning).toMatchObject({ status: "done" });
  expect(await types()).toContain(Planned.name);
});

test("a chat message starts a bot session that runs until the test exits it", async () => {
  app = await testApp(config);
  expect(await app.send(Ask.create({ question: "" }))).toMatchObject({
    status: "rejected",
    reason: "Ask something.",
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  expect(app.sessions.specs.map((spec) => spec.command)).toEqual(["helper"]);
  expect(await types()).not.toContain("stelis.RunSucceeded");
  app.sessions.processes[0]!.exit(0);
  await app.settled();
  expect(await types()).toContain("stelis.RunSucceeded");
});

test("a fake bot answers with the bot's tools, as its session, and exits when done", async () => {
  app = await testApp(config, {
    bots: {
      helper: async (session) => {
        const [question] = session.messages;
        await session.tool(Answer, { text: `re: ${question!.content}` });
        await session.say("done");
      },
    },
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  const events = await app.events();
  const answer = events.find((entry) => Answer.is(entry))!;
  const session = events.find((entry) => entry.type === "stelis.RunStarted")!;
  expect(answer.runId).toBe(session.runId);
  expect(answer.origin).toBe("bot:helper");
  expect(events.find((entry) => Answered.is(entry))?.payload).toEqual({
    text: "re: why?",
  });
  expect(await types()).toEqual(
    expect.arrayContaining([
      "stelis.ChannelMessageSent",
      "stelis.RunSucceeded",
    ]),
  );
});

test("a bot works in the folder it is made with, which must exist on disk", async () => {
  const folder = await mkdtemp(join(tmpdir(), "stelis-test-app-"));
  try {
    app = await testApp({
      ...config,
      agents: { claude: {} },
      botTemplates: [
        defineBotTemplate({
          name: "helper",
          configurable: {},
          newSession: "helper",
          mcpTools: [Answer],
          agent: "claude",
        }),
      ],
      seedData: [],
    });
    expect(
      await app.send(
        CreateBot.create({
          name: "Helper",
          template: "helper",
          folder: join(folder, "missing"),
        }),
      ),
    ).toMatchObject({
      status: "rejected",
      reason: `There is no folder at "${join(folder, "missing")}".`,
    });

    const made = await app.send(
      CreateBot.create({ name: "Helper", template: "helper", folder }),
    );
    expect(made).toMatchObject({ status: "done", result: { folder } });
    await app.settled();
    expect(app.sessions.specs.map(({ cwd }) => cwd)).toEqual([folder]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a fake bot that throws fails its session", async () => {
  app = await testApp(config, {
    bots: {
      helper: () => {
        throw new Error("no answer");
      },
    },
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  expect(await types()).toContain("stelis.RunFailed");
});

test("a query handler reads a read model kept in memory, with the rows of every event appended before the query", async () => {
  const ListAnswers = query("ListAnswers", z.object({}), {
    result: z.object({ texts: z.array(z.string()) }),
  });
  const answers = defineReadModel({
    file: "data/answers.db",
    events: [Answered],
    schema: "create table answers (position integer primary key, text text)",
    apply(event, db) {
      if (Answered.is(event)) {
        db.query("insert into answers (position, text) values (?, ?)", [
          event.position,
          event.payload.text,
        ]);
      }
    },
  });
  app = await testApp({
    api: local({ db: "postgres://unused" }),
    events: { Answered },
    commands: { ListAnswers },
    readModels: { answers },
    handlers: [
      defineHandler({
        trigger: ListAnswers,
        handler: async (_query, { readModel }) => {
          const db = await readModel(answers);
          const rows = db.query<{ text: string }>(
            "select text from answers order by position",
          );
          return { texts: rows.map((row) => row.text) };
        },
      }),
    ],
  });

  await app.emit(Answered.create({ text: "one" }));
  await app.emit(Answered.create({ text: "two" }));

  expect(await app.query(ListAnswers.create({}))).toEqual({
    texts: ["one", "two"],
  });
});

test("a plugin's query handler reads the plugin's read model, with the rows of every event appended before the query", async () => {
  const CompanySaved = event(
    "catalogue.CompanySaved",
    z.object({ name: z.string() }),
  );
  const FindCompanies = query("catalogue.FindCompanies", z.object({}), {
    result: z.object({ names: z.array(z.string()) }),
  });
  const companies = defineReadModel({
    file: "data/companies.db",
    events: [CompanySaved],
    schema: "create table companies (name text primary key)",
    apply(event, db) {
      if (CompanySaved.is(event)) {
        db.query("insert into companies (name) values (?)", [
          event.payload.name,
        ]);
      }
    },
  });
  const catalogue = definePlugin({
    name: "catalogue",
    events: { CompanySaved },
    commands: { FindCompanies },
    readModels: { companies },
    handlers: [
      defineHandler({
        trigger: FindCompanies,
        handler: async (_query, { readModel }) => {
          const db = await readModel(companies);
          const rows = db.query<{ name: string }>(
            "select name from companies order by name",
          );
          return { names: rows.map((row) => row.name) };
        },
      }),
    ],
  });
  app = await testApp({
    api: local({ db: "postgres://unused" }),
    events: {},
    plugins: [catalogue],
  });

  await app.emit(CompanySaved.create({ name: "Acme" }));
  await app.emit(CompanySaved.create({ name: "Bolt" }));

  expect(await app.query(FindCompanies.create({}))).toEqual({
    names: ["Acme", "Bolt"],
  });
});
