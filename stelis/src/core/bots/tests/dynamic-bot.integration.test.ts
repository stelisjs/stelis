import { fileURLToPath } from "node:url";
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
