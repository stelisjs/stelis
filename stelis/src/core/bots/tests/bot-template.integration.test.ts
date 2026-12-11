import { fileURLToPath } from "node:url";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { STELIS_MCP_PROTOCOL_VERSION } from "../../../adapters/mcp/tools.js";
import { afterAll, afterEach, expect, test } from "vite-plus/test";
import {
  killSpawned,
  startServer,
  stopCli,
  testLog,
  type StartedCli,
  type TestLog,
} from "../../../../test/helpers/cli.js";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../../test/fixtures/${name}`, import.meta.url));
const project = fixture("bot-template-project");
const seeded = fixture("seeded-project");

let server: StartedCli | undefined;
const logs: TestLog[] = [];

afterEach(async () => {
  if (server) {
    await stopCli(server);
  }
  server = undefined;
  for (const log of logs.splice(0)) {
    log.remove();
  }
});

afterAll(() => killSpawned());

async function start(file: string, dir: string): Promise<void> {
  if (server) {
    await stopCli(server);
  }
  server = await startServer({ STELIS_DB: file, STELIS_PORT: "0" }, dir);
}

function newLog(): TestLog {
  const log = testLog();
  logs.push(log);
  return log;
}

const url = (path: string) => `http://localhost:${server!.port}${path}`;

async function send(type: string, payload: unknown): Promise<any> {
  const response = await fetch(url("/api/commands?await=true"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
  return await response.json();
}

async function done(type: string, payload: unknown): Promise<any> {
  const outcome = await send(type, payload);
  expect(outcome.status, JSON.stringify(outcome)).toBe("done");
  return outcome.result;
}

async function query(name: string, input: unknown = {}): Promise<any> {
  const response = await fetch(
    url(
      `/api/queries/${name}?input=${encodeURIComponent(JSON.stringify(input))}`,
    ),
  );
  expect(response.status).toBe(200);
  return await response.json();
}

async function events(type: string): Promise<any[]> {
  const response = await fetch(url(`/api/events?types=${type}`));
  return ((await response.json()) as { events: any[] }).events;
}

async function bots(): Promise<any[]> {
  return (await query("stelis.ListBots")).bots;
}

async function reply(channelId: string, after: string): Promise<string> {
  let content: string | undefined;
  await expect
    .poll(async () => {
      const { messages } = await query("stelis.ReadChannel", {
        channelId,
        after,
      });
      content = messages.find(
        (message: { authorId: string }) =>
          message.authorId !== "user" && message.authorId !== "system",
      )?.content;
      return content;
    })
    .toBeDefined();
  return content!;
}

async function say(channelId: string, content: string): Promise<string> {
  const { messageId } = await done("stelis.SendChannelMessage", {
    channelId,
    content,
  });
  return messageId;
}

test("a bot made from a template answers and keeps its changes after a restart", async () => {
  const { file } = newLog();
  await start(file, project);
  const [first, second] = await Promise.all([
    done("stelis.CreateBot", {
      name: "helper",
      template: "echo",
      config: { prefix: "Hi" },
    }),
    done("stelis.CreateBot", {
      name: "helper",
      template: "echo",
      config: { prefix: "Hi" },
    }),
  ]);
  expect(first.id).not.toBe(second.id);
  const { channelId } = await done("stelis.OpenChannel", { bot: first.id });
  expect(await reply(channelId, await say(channelId, "first"))).toBe(
    "Hi: first!",
  );
  await done("stelis.UpdateBot", { ...first, name: "Renamed helper" });

  await start(file, project);
  expect(await bots()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: first.id, name: "Renamed helper" }),
      expect.objectContaining({ id: second.id, name: "helper" }),
    ]),
  );
  expect(await reply(channelId, await say(channelId, "second"))).toBe(
    "Hi: second!",
  );
});

test("a new database gets the seeded bot and channel on its first start, and a later start appends nothing to them", async () => {
  const { file } = newLog();
  await start(file, seeded);
  expect(await bots()).toEqual([
    expect.objectContaining({
      id: "seeded",
      name: "Seeded helper",
      template: "echo",
      version: 1,
    }),
  ]);
  expect((await query("stelis.ListChannels")).channels).toEqual([
    expect.objectContaining({
      channelId: "planning",
      name: "planning",
      bots: [{ bot: "seeded", notify: "mentions" }],
    }),
  ]);
  const [created] = await events("stelis.BotCreated");
  expect(created.streamId).toBe("bot:seeded");
  const opened = await events("stelis.ChannelOpened");

  const edited = await done("stelis.UpdateBot", {
    ...(await bots())[0],
    tools: undefined,
    name: "Edited helper",
    version: 1,
  });
  expect(edited).toMatchObject({ id: "seeded", version: 2 });
  expect(await reply("planning", await say("planning", "@seeded ready"))).toBe(
    "Hi: @seeded ready!",
  );

  await start(file, seeded);
  expect(await bots()).toEqual([
    expect.objectContaining({
      id: "seeded",
      name: "Edited helper",
      version: 2,
    }),
  ]);
  expect(await events("stelis.BotCreated")).toHaveLength(1);
  expect(await events("stelis.ChannelOpened")).toEqual(opened);
});

test("a bot's session has the tools of the plugins it names, and only those", async () => {
  const { file } = newLog();
  await start(file, project);
  const session = async (plugins?: string[]) => {
    const { id: bot } = await done("stelis.CreateBot", {
      name: plugins ? "Scout" : "Critic",
      template: "lister",
      ...(plugins ? { plugins } : {}),
    });
    const started = async () =>
      (await events("stelis.RunStarted")).find(
        (event) => event.payload.tags.bot === bot,
      );
    await expect.poll(started).toBeDefined();
    const { runId, tags } = (await started()).payload;
    const client = new Client(
      { name: "bot-plugins-test", version: "1" },
      { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url("/mcp")), {
        requestInit: { headers: { "X-Stelis-Run-Id": runId } },
      }),
    );
    try {
      return {
        command: tags.command as string,
        tools: (await client.listTools()).tools.map(({ name }) => name),
      };
    } finally {
      await client.close();
    }
  };
  const scout = await session(["catalogue"]);
  expect(scout.command).toContain(
    "--allowedTools mcp__stelis__catalogue.SaveEntries",
  );
  expect(scout.tools).toContain("catalogue.SaveEntries");
  const critic = await session();
  expect(critic.command).not.toContain("catalogue");
  expect(critic.tools).not.toContain("catalogue.SaveEntries");
});
