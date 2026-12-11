import { afterEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { defineBotTemplate } from "../../bots/definitions/bot-template.js";
import type { StelisConfig } from "../../config/services/config.js";
import { ConfigError } from "../../config/errors/config-errors.js";
import { resolveConfig } from "../../config/services/config.js";
import {
  BotCreated,
  ChannelToolFinished,
  ChannelToolStarted,
} from "../../system/events/stelis-events.js";
import {
  ReadRegistry,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  defineHandler,
  defineProcessManager,
} from "../../runs/definitions/reaction.js";
import { projection } from "../definitions/projection.js";
import { command, query } from "../definitions/command.js";
import { event } from "../definitions/event.js";
import { eventUnion } from "../definitions/event-union.js";
import { testApp, type TestApp } from "../../../testing/index.js";
import { local } from "../../config/definitions/api.js";

const Noted = event("Noted", z.object({ text: z.string() }));
const AddNote = command("AddNote", z.object({ text: z.string() }));
const ReadNotes = query(
  "ReadNotes",
  z.object({ containing: z.string().default("") }),
  {
    result: z.object({ notes: z.array(z.string()) }),
  },
);
const ReadBroken = query(
  "ReadBroken",
  z.object({ mode: z.enum(["throw", "invalid"]) }),
  {
    result: z.object({ notes: z.array(z.string()) }),
  },
);

const notes = projection(eventUnion(Noted), {
  initial: (): string[] => [],
  reduce: (state, { payload }) => [...state, payload.text],
});

const handlers = [
  defineHandler({
    trigger: AddNote,
    handler: async ({ payload }, { emit }) => {
      await emit(Noted.create(payload));
    },
  }),
  defineHandler({
    trigger: ReadNotes,
    handler: async ({ payload }, { getState }) => ({
      notes: (await getState(notes)).filter((note) =>
        note.includes(payload.containing),
      ),
    }),
  }),
  defineHandler({
    trigger: ReadBroken,
    handler: async ({ payload }) => {
      if (payload.mode === "throw") {
        throw new Error("The calendar is unreachable.");
      }
      return { notes: "not a list" } as never;
    },
  }),
];

const config = {
  api: local({ db: "postgres://unused" }),
  events: { Noted },
  commands: { AddNote, ReadNotes, ReadBroken },
  handlers,
} satisfies StelisConfig;

let app: TestApp | undefined;

afterEach(async () => {
  await app?.stop();
  app = undefined;
});

describe("a query", () => {
  test("answers from its handler's getState and appends nothing", async () => {
    app = await testApp(config);
    await app.send(AddNote.create({ text: "buy clay" }));
    await app.send(AddNote.create({ text: "fire the kiln" }));
    const before = app.log.length;

    expect(await app.query(ReadNotes.create({ containing: "kiln" }))).toEqual({
      notes: ["fire the kiln"],
    });
    await app.settled();
    expect(app.log).toHaveLength(before);
  });

  test("rejects with the handler's reason, or when its result does not parse", async () => {
    app = await testApp(config);

    await expect(
      app.query(ReadBroken.create({ mode: "throw" })),
    ).rejects.toMatchObject({
      name: "QueryRejected",
      message: "The calendar is unreachable.",
    });
    await expect(
      app.query(ReadBroken.create({ mode: "invalid" })),
    ).rejects.toMatchObject({
      name: "QueryRejected",
      message: expect.stringContaining(
        'Handler for query "ReadBroken" returned no valid result',
      ),
    });
  });

  test("is a GET with its input as one URL-encoded JSON parameter", async () => {
    app = await testApp(config);
    await app.send(AddNote.create({ text: "buy clay" }));
    const { url } = await app.serve();
    const ask = (name: string, input: unknown) =>
      fetch(
        `${url}/api/queries/${name}?input=${encodeURIComponent(JSON.stringify(input))}`,
      );

    const answered = await ask("ReadNotes", { containing: "clay" });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toEqual({ notes: ["buy clay"] });
    expect(await (await fetch(`${url}/api/queries/ReadNotes`)).json()).toEqual({
      notes: ["buy clay"],
    });

    const unknown = await ask("AddNote", { text: "x" });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: { code: "unknown_query_type" },
    });

    const invalid = await ask("ReadNotes", { containing: 7 });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: {
        code: "invalid_payload",
        details: [expect.objectContaining({ path: ["containing"] })],
      },
    });

    const rejected = await ask("ReadBroken", { mode: "throw" });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({
      error: {
        code: "query_rejected",
        message: "The calendar is unreachable.",
      },
    });
  });

  test("is listed in the registry under its own kind", async () => {
    app = await testApp(config);
    const { url } = await app.serve();

    const registry = (await (
      await fetch(`${url}/api/queries/${ReadRegistry.name}`)
    ).json()) as Record<string, { name: string }[]>;
    const projectQueries = registry["queries"]!.filter(
      ({ name }) => !name.startsWith("stelis."),
    );
    expect(projectQueries.map(({ name }) => name)).toEqual([
      "ReadNotes",
      "ReadBroken",
    ]);
    expect(registry["commands"]!.map(({ name }) => name)).not.toContain(
      "ReadNotes",
    );
  });

  test("is a read-only bot tool whose call the chat still records", async () => {
    let answer: unknown;
    app = await testApp(
      {
        ...config,
        mcp: { tools: [ReadNotes] },
        botTemplates: [
          defineBotTemplate({
            name: "scribe",
            configurable: {},
            newSession: "scribe",
            mcpTools: [ReadNotes],
          }),
        ],
        seedData: [
          BotCreated.create({
            id: "scribe",
            name: "Scribe",
            template: "scribe",
            config: {},
          }),
        ],
      },
      {
        bots: {
          scribe: async (session) => {
            answer = await session.tool(ReadNotes, { containing: "clay" });
          },
        },
      },
    );
    await app.send(AddNote.create({ text: "buy clay" }));

    await app.send(
      SendChannelMessage.create({ bot: "scribe", content: "what do I need?" }),
    );
    await app.settled();

    expect(answer).toEqual({ result: { notes: ["buy clay"] } });
    expect(app.log.filter((entry) => entry.type === "ReadNotes")).toEqual([]);
    expect(
      app.log.find((entry) => ChannelToolStarted.is(entry))?.payload,
    ).toMatchObject({
      tool: "ReadNotes",
      input: { containing: "clay" },
    });
    expect(
      app.log.find((entry) => ChannelToolFinished.is(entry))?.payload,
    ).toMatchObject({
      output: expect.stringContaining("buy clay"),
    });
  });
});

describe("the registry", () => {
  const resolve = (overrides: Partial<StelisConfig>) =>
    resolveConfig({ ...config, ...overrides }, "config.ts");

  test("refuses a query with no handler", () => {
    expect(() => resolve({ handlers: handlers.slice(0, 2) })).toThrow(
      new ConfigError(
        'Query "ReadBroken" has no handler. Every query in `commands` has exactly one. (config at "config.ts")',
      ),
    );
  });

  test("refuses a process manager triggered by a query", () => {
    expect(() =>
      defineProcessManager({
        trigger: ReadNotes as never,
        handler: async () => {},
      }),
    ).toThrow('Process manager triggers on query "ReadNotes".');
  });
});
