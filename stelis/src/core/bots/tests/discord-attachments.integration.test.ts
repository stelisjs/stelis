import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import {
  startServer,
  stopCli,
  testLog,
  type StartedCli,
} from "../../../../test/helpers/cli.js";

const log = testLog();
const project = fileURLToPath(
  new URL(
    "../../../../test/fixtures/discord-attachments-project",
    import.meta.url,
  ),
);
let dir: string;
let server: StartedCli | undefined;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "discord-bot-files-"));
});
afterAll(async () => {
  if (server) {
    await stopCli(server);
  }
  log.remove();
  await rm(dir, { recursive: true, force: true });
});
const boot = async () =>
  (server = await startServer(
    { STELIS_DB: log.file, STELIS_PORT: "0", STELIS_UPLOADS_DIR: dir },
    project,
  ));
const url = (path: string) => `http://127.0.0.1:${server!.port}${path}`;
async function api(path: string, body?: unknown) {
  const response = await fetch(
    url(path),
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  expect(response.ok, await response.clone().text()).toBe(true);
  return response.json();
}
const importMessage = (id: string, content = "", fileIds = ["90"]) =>
  api("/api/commands?await=true", {
    type: "discord.ImportMessage",
    payload: {
      messageId: id,
      channelId: "42",
      authorId: "7",
      authorIsBot: false,
      content,
      timestamp: "now",
      remoteAttachments: fileIds.map((id) => ({
        id,
        filename: `../${id}.txt`,
        size: 0,
        url: `https://cdn.discordapp.com/attachments/42/${id}/${id}.txt?hm=secret`,
      })),
    },
  });
const expected = (id: string) => ({
  filename: `${id}.txt`,
  bytes: `bytes ${id}`,
});

test("Discord files reach real bot sessions, waiting MCP calls, queued messages and restart downloads", async () => {
  await boot();
  await importMessage("100", "queue", ["90", "91"]);
  await expect.poll(async () => (await api("/api/chats")).chats.length).toBe(1);
  const channelId: string = (await api("/api/chats")).chats[0].channelId;
  const reply = async (after?: string) =>
    (
      await api(
        `/api/channels/${channelId}/wait?from=bot${after ? `&after=${after}` : ""}`,
      )
    ).message;
  const first = await reply();
  expect(JSON.parse(first.content)).toMatchObject({
    pending: [expected("90"), expected("91")],
    history: [expected("90"), expected("91")],
  });
  await importMessage("101", "", ["92"]);
  const queued = await reply(first.messageId);
  expect(JSON.parse(queued.content)).toMatchObject({
    pending: [expected("92")],
  });
  await expect
    .poll(async () => (await api(`/api/channels/${channelId}`)).status)
    .toBe("idle");
  await importMessage("102", "wait", []);
  const waiting = await reply(queued.messageId);
  await expect
    .poll(
      async () => (await api(`/api/channels/${channelId}`)).waitingForMessage,
    )
    .toBe(true);
  await importMessage("103", "", ["93"]);
  expect(JSON.parse((await reply(waiting.messageId)).content)).toEqual({
    waited: [expected("93")],
  });
  await expect
    .poll(async () => (await api(`/api/channels/${channelId}`)).status)
    .toBe("idle");
  const messages = (await api(`/api/channels/${channelId}/messages`)).messages;
  const files = messages.flatMap((message: any) => message.attachments ?? []);
  expect(files).toHaveLength(4);
  expect(files.every((file: any) => !file.path)).toBe(true);
  for (const file of files) {
    expect(await readFile(join(dir, file.attachmentId), "utf8")).toBe(
      `bytes ${file.filename.slice(0, 2)}`,
    );
  }
  await stopCli(server!);
  server = undefined;
  await boot();
  expect((await api(`/api/channels/${channelId}/messages`)).messages).toEqual(
    messages,
  );
  expect(await readdir(dir)).toHaveLength(4);
  const response = await fetch(
    url(`/api/channels/${channelId}/attachments/${files[0].attachmentId}`),
  );
  expect(response.headers.get("content-disposition")).toContain("attachment;");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await response.text()).toBe("bytes 90");
  await importMessage("100", "queue", ["90", "91"]);
  expect(server!.output()).not.toContain("Mock CDN download");
});
