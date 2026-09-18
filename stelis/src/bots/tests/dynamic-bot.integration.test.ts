import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  killSpawned,
  startServer,
  stopCli,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name, url } = testDatabase("dynamic_bots_test");
const project = fileURLToPath(
  new URL("../../../test/fixtures/dynamic-bot-project", import.meta.url),
);
let server: StartedCli | undefined;
beforeAll(async () => {
  await withAdmin(`create database ${name}`);
});
afterAll(async () => {
  if (server) await stopCli(server);
  killSpawned();
  await withAdmin(`drop database if exists ${name} with (force)`);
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

test("a project with only dynamic templates creates, runs and reopens a persisted bot after restart", async () => {
  server = await startServer({ DATABASE_URL: url, STELIS_PORT: "0" }, project);
  const competing = await Promise.all([
    request("/api/bots", { name: "helper", template: "echo", config: { prefix: "Hi" } }),
    request("/api/bots", { name: "helper", template: "echo", config: { prefix: "Hi" } }),
  ]);
  expect(competing.map((result) => result.status).sort()).toEqual([201, 201]);
  const botId = competing[0].body.id;
  expect(botId).not.toBe(competing[1].body.id);
  const opened = await request(`/api/bots/${botId}/chats`, {});
  expect(opened.status).toBe(201);
  const chatId = opened.body.chatId;
  const first = await request(`/api/chats/${chatId}/messages`, { content: "first" });
  const reply = await request(`/api/chats/${chatId}/wait?from=bot&after=${first.body.messageId}`);
  expect(reply.body.message.content).toBe("Hi: first!");
  await expect.poll(async () => (await request(`/api/chats/${chatId}`)).body.status).toBe("idle");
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
  server = await startServer({ DATABASE_URL: url, STELIS_PORT: "0" }, project);
  expect(await request("/api/bots")).toMatchObject({
    body: { bots: [{ id: botId, name: "Renamed helper" }, { name: "helper" }] },
  });
  const second = await request(`/api/chats/${chatId}/messages`, { content: "second" });
  const resumed = await request(
    `/api/chats/${chatId}/wait?from=bot&after=${second.body.messageId}`,
  );
  expect(resumed.body.message.content).toMatch(/^Hi resumed .+: second!$/);
  expect(
    await request("/api/bots", { name: "helper", template: "echo", config: { prefix: "Other" } }),
  ).toMatchObject({ status: 201 });
});
