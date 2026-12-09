import { fileURLToPath } from "node:url";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { STELIS_MCP_PROTOCOL_VERSION } from "../../../adapters/mcp/tools.js";
import { afterAll, expect, test } from "vite-plus/test";
import {
  killSpawned,
  startServer,
  stopCli,
  testLog,
  type StartedCli,
} from "../../../../test/helpers/cli.js";

const log = testLog();
const project = fileURLToPath(
  new URL("../../../../test/fixtures/dynamic-bot-project", import.meta.url),
);
let server: StartedCli | undefined;
afterAll(async () => {
  if (server) {
    await stopCli(server);
  }
  killSpawned();
  log.remove();
});

async function request(path: string, body?: unknown, method = "POST") {
  const response = await fetch(
    `http://localhost:${server!.port}${path}`,
    body === undefined
      ? {}
      : {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  return { status: response.status, body: (await response.json()) as any };
}

test("a project with only dynamic templates creates and runs a persisted bot after restart", async () => {
  server = await startServer(
    { STELIS_DB: log.file, STELIS_PORT: "0" },
    project,
  );
  const competing = await Promise.all([
    request("/api/bots", {
      name: "helper",
      template: "echo",
      config: { prefix: "Hi" },
    }),
    request("/api/bots", {
      name: "helper",
      template: "echo",
      config: { prefix: "Hi" },
    }),
  ]);
  expect(competing.map((result) => result.status).sort()).toEqual([201, 201]);
  const botId = competing[0].body.id;
  expect(botId).not.toBe(competing[1].body.id);
  const opened = await request(`/api/bots/${botId}/chats`, {});
  expect(opened.status).toBe(201);
  const channelId = opened.body.channelId;
  const first = await request(`/api/channels/${channelId}/messages`, {
    content: "first",
  });
  const reply = await request(
    `/api/channels/${channelId}/wait?from=bot&after=${first.body.messageId}`,
  );
  expect(reply.body.message.content).toBe("Hi: first!");
  await expect
    .poll(async () => (await request(`/api/channels/${channelId}`)).body.status)
    .toBe("idle");
  expect(
    await request(
      `/api/bots/${botId}`,
      {
        ...competing[0].body,
        name: "Renamed helper",
      },
      "PUT",
    ),
  ).toMatchObject({ status: 200, body: { id: botId, name: "Renamed helper" } });
  await stopCli(server);
  server = undefined;
  server = await startServer(
    { STELIS_DB: log.file, STELIS_PORT: "0" },
    project,
  );
  const restoredBots = (await request("/api/bots")).body.bots;
  expect(restoredBots).toHaveLength(2);
  expect(restoredBots).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: botId, name: "Renamed helper" }),
      expect.objectContaining({ id: competing[1].body.id, name: "helper" }),
    ]),
  );
  const second = await request(`/api/channels/${channelId}/messages`, {
    content: "second",
  });
  const secondReply = await request(
    `/api/channels/${channelId}/wait?from=bot&after=${second.body.messageId}`,
  );
  expect(secondReply.body.message.content).toBe("Hi: second!");
  expect(
    await request("/api/bots", {
      name: "helper",
      template: "echo",
      config: { prefix: "Other" },
    }),
  ).toMatchObject({ status: 201 });
});

test("startup initializes an editable bot before serving the API and preserves it after restart", async () => {
  if (server) {
    await stopCli(server);
  }
  server = undefined;
  const initializedLog = testLog();
  try {
    const initializedProject = fileURLToPath(
      new URL("../../../../test/fixtures/seeded-project", import.meta.url),
    );
    server = await startServer(
      { STELIS_DB: initializedLog.file, STELIS_PORT: "0" },
      initializedProject,
    );
    const initial = (await request("/api/bots")).body.bots;
    expect(initial).toHaveLength(1);
    expect(initial[0]).toMatchObject({
      id: "seeded",
      name: "Seeded helper",
      version: 1,
    });
    expect(
      await request(
        "/api/bots/seeded",
        { ...initial[0], tools: undefined, name: "Edited helper" },
        "PUT",
      ),
    ).toMatchObject({ status: 200, body: { version: 2 } });
    const opened = await request("/api/bots/seeded/chats", {});
    expect(opened.status).toBe(201);
    const channelId = opened.body.channelId;
    const sent = await request(`/api/channels/${channelId}/messages`, {
      content: "ready",
    });
    const reply = await request(
      `/api/channels/${channelId}/wait?from=bot&after=${sent.body.messageId}`,
    );
    expect(reply.body.message.content).toBe("Hi: ready!");
    await expect
      .poll(
        async () => (await request(`/api/channels/${channelId}`)).body.status,
      )
      .toBe("idle");
    await stopCli(server);
    server = undefined;
    server = await startServer(
      { STELIS_DB: initializedLog.file, STELIS_PORT: "0" },
      initializedProject,
    );
    const restored = (await request("/api/bots")).body.bots;
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      id: "seeded",
      name: "Edited helper",
      version: 2,
    });
  } finally {
    if (server) {
      await stopCli(server);
    }
    server = undefined;
    initializedLog.remove();
  }
});

test("a bot's session has the tools of the plugins it names, and only those", async () => {
  if (server) {
    await stopCli(server);
  }
  server = undefined;
  const pluginLog = testLog();
  try {
    server = await startServer(
      { STELIS_DB: pluginLog.file, STELIS_PORT: "0" },
      project,
    );
    const send = async (type: string, payload: unknown) => {
      const { status, body } = await request("/api/commands?await=true", {
        type,
        payload,
      });
      expect(body.status, JSON.stringify(body)).toBe("done");
      expect(status).toBe(200);
      return body.result;
    };
    const session = async (plugins?: string[]) => {
      const { id: bot } = await send("stelis.CreateDynamicBot", {
        name: plugins ? "Scout" : "Critic",
        template: "lister",
        ...(plugins ? { plugins } : {}),
      });
      const { channelId } = await send("stelis.OpenChannel", { bot });
      await send("stelis.SendChannelMessage", {
        bot,
        channelId,
        content: "go",
      });
      const started = async () =>
        (await request("/api/events?types=stelis.RunStarted")).body.events.find(
          (event: any) => event.payload.tags.bot === bot,
        );
      await expect.poll(started).toBeDefined();
      const { runId, tags } = (await started()).payload;
      const client = new Client(
        { name: "bot-plugins-test", version: "1" },
        { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
      );
      await client.connect(
        new StreamableHTTPClientTransport(
          new URL(`http://localhost:${server!.port}/mcp`),
          { requestInit: { headers: { "X-Stelis-Run-Id": runId } } },
        ),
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
  } finally {
    if (server) {
      await stopCli(server);
    }
    server = undefined;
    pluginLog.remove();
  }
});
