import { uuidv7 } from "uuidv7";
import {
  mkdtemp,
  mkdir,
  symlink,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { FileAttachmentStore } from "../../../fs/attachment-store.js";
import { AttachmentUrls } from "../../../../core/bots/services/attachment-urls.js";
import { ChannelBoard } from "../../../../core/bots/services/channel-board.js";
import {
  ChatService,
  type ChatSessions,
} from "../../../../core/bots/services/chat-service.js";
import type { Attachment } from "../../../../core/bots/definitions/attachment.js";
import { defineBotTemplate } from "../../../../core/bots/definitions/bot-template.js";
import { BotRegistry } from "../../../../core/bots/services/bot-registry.js";
import { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry } from "../../../../core/eventsourcing/definitions/event.js";
import { buildCommandRegistry } from "../../../../core/eventsourcing/definitions/command.js";
import {
  SendChannelMessage,
  stelisCommands,
} from "../../../../core/system/commands/stelis-commands.js";
import {
  BotCreated,
  stelisEvents,
} from "../../../../core/system/events/stelis-events.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { MemoryStore } from "../../../../testing/memory-store.js";
import { sendChannelMessageHandler } from "../../../../core/bots/handlers/chat-handlers.js";
import { ReactionRouter } from "../../../../core/runs/services/reaction-router.js";
import { noSteps } from "../../../../main/no-steps.js";
import { createStelisServer, type StelisServer } from "../app.js";

let dir: string;
let board: ChannelBoard;
let bots: BotRegistry | undefined;
let chats: ChatService;
let server: StelisServer;
let base: string;
let channelId: string;
let attachments: FileAttachmentStore;
let attachmentUrls: AttachmentUrls;
let log: EventLog;
let store: MemoryStore;
let reactions: ReactionRouter;
const received = vi.fn();

async function boot(maxFileSize = 8, uploadDir = "uploads") {
  bots?.stop();
  const registry = new BotRegistry({
    log,
    templates: [
      defineBotTemplate({
        name: "reader",
        configurable: {},
        newSession: "true",
      }),
    ],
  });
  bots = registry;
  await registry.start();
  board = new ChannelBoard({ log });
  await board.start();
  attachments = new FileAttachmentStore(dir, {
    dir: uploadDir,
    maxFileSize,
    maxFiles: 2,
  });
  attachmentUrls = new AttachmentUrls(attachments);
  await attachments.sweep(board.all());
  chats = new ChatService({
    log,
    board,
    attachments,
    attachmentUrls,
    bots: registry,
    sessions: {
      received,
      status: () => ({ queued: 0 }),
    } as unknown as ChatSessions,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  chats.start();
  reactions = new ReactionRouter({
    log,
    handlers: [sendChannelMessageHandler],
    executor: noSteps,
    host: { chats },
    attachments,
  });
  await reactions.start();
  server = createStelisServer({
    log,
    chats,
    attachments,
    reactions,
    uploads: attachments,
    runService: {} as RunService,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
  attachmentUrls.serveAt(base);
}

beforeEach(async () => {
  received.mockClear();
  dir = await mkdtemp(join(tmpdir(), "stelis-uploads-"));
  store = new MemoryStore();
  log = new EventLog({
    store,
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });
  await log.append(
    BotCreated.create({
      id: "reader",
      name: "Reader",
      template: "reader",
      config: {},
    }),
    { origin: "test" },
  );
  await boot();
  channelId = (await chats.open("reader")).channelId;
});
afterEach(async () => {
  await server?.close();
  await reactions?.stop();
  chats?.stop();
  board?.stop();
  bots?.stop();
  bots = undefined;
  await rm(dir, { recursive: true, force: true });
});

function form(names = ["note.txt"], bytes = "hello") {
  const body = new FormData();
  body.append("content", "");
  for (const name of names) {
    body.append("files", new Blob([bytes], { type: "text/plain" }), name);
  }
  return body;
}
const upload = (body: BodyInit, headers?: HeadersInit) =>
  fetch(`${base}/api/channels/${channelId}/messages`, {
    method: "POST",
    body,
    headers,
  });
const download = (id: string, chat = channelId) =>
  fetch(`${base}/api/channels/${chat}/attachments/${id}`);

test("downloads files from the default hidden upload directory", async () => {
  await server.close();
  await reactions.stop();
  chats.stop();
  board.stop();
  await boot(8, ".stelis/uploads");
  expect((await upload(form())).status).toBe(202);
  const file = chats.messages(channelId)[0].attachments![0];
  const response = await download(file.attachmentId);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("hello");
});

test("a JSON body is refused and attachment-only messages survive replay with identical bytes", async () => {
  const json = await upload(JSON.stringify({ content: "text" }), {
    "content-type": "application/json",
  });
  expect(json.status).toBe(400);
  expect(((await json.json()) as { error: { code: string } }).error.code).toBe(
    "invalid_body",
  );
  expect(chats.messages(channelId)).toEqual([]);
  const response = await upload(form());
  expect(response.status).toBe(202);
  const message = chats.messages(channelId).at(-1)!;
  expect(message.content).toBe("");
  const file = message.attachments![0];
  expect(file).toMatchObject({
    filename: "note.txt",
    size: 5,
    mediaType: "text/plain",
  });
  expect(received.mock.calls.at(-1)).toEqual(["reader", message]);
  expect(JSON.stringify(store.committed)).not.toContain(dir);
  expect(
    await readFile(attachmentUrls.forBot(message).attachments![0].path, "utf8"),
  ).toBe("hello");
  const orphanId = uuidv7();
  const directoryId = uuidv7();
  const symlinkId = uuidv7();
  await writeFile(join(attachments.dir, orphanId), "orphan");
  await writeFile(join(attachments.dir, "unrelated.txt"), "keep");
  await mkdir(join(attachments.dir, directoryId));
  await symlink(
    join(attachments.dir, "unrelated.txt"),
    join(attachments.dir, symlinkId),
  );
  await server.close();
  await reactions.stop();
  chats.stop();
  board.stop();
  await boot();
  expect(chats.messages(channelId).at(-1)).toEqual(message);
  expect(await (await download(file.attachmentId)).text()).toBe("hello");
  expect((await readdir(attachments.dir)).sort()).toEqual(
    [file.attachmentId, directoryId, symlinkId, "unrelated.txt"].sort(),
  );
});

test.each([
  ["too large", () => form(["big"], "123456789")],
  ["too many", () => form(["one", "two", "three"])],
])("refuses %s and cleans every file", async (_label, body) => {
  expect((await upload(body())).status).toBe(413);
  await vi.waitFor(async () =>
    expect(await readdir(attachments.dir)).toEqual([]),
  );
  expect(await readdir(attachments.dir)).toEqual([]);
  expect(chats.messages(channelId)).toEqual([]);
});

test("accepts exactly the file and byte limits", async () => {
  expect((await upload(form(["one", "two"], "12345678"))).status).toBe(202);
});

test("refuses foreign-origin multipart POSTs before writing", async () => {
  expect(
    (await upload(form(), { origin: "https://foreign.example" })).status,
  ).toBe(403);
  expect(await readdir(attachments.dir)).toEqual([]);
});

test("cleans files if the bots' process rejects the message", async () => {
  vi.spyOn(chats, "receive").mockRejectedValueOnce(new Error("append failed"));
  const response = await upload(form());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: { code: "message_refused", message: "append failed" },
  });
  expect(await readdir(attachments.dir)).toEqual([]);
});

test("downloads only attachments owned by the requested chat", async () => {
  await upload(form());
  const id = chats.messages(channelId)[0].attachments![0].attachmentId;
  expect((await download("missing")).status).toBe(404);
  const other = (await chats.open("reader")).channelId;
  expect((await download(id, other)).status).toBe(404);
});

test.each(["text/html", "image/svg+xml"])(
  "forces %s downloads with a safe unicode filename",
  async (mediaType) => {
    const name = "č$(x);'&.html";
    const body = new FormData();
    body.append(
      "files",
      new Blob(["<svg/>"], { type: mediaType }),
      `../../${name}`,
    );
    expect((await upload(body)).status).toBe(202);
    const file = chats.messages(channelId)[0].attachments![0];
    expect(file.filename).toBe(name);
    expect(await readdir(attachments.dir)).toEqual([file.attachmentId]);
    const response = await download(file.attachmentId);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toContain(
      "attachment;",
    );
    expect(response.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''%C4%8D",
    );
    expect(response.headers.get("content-type")).toContain(mediaType);
  },
);

test("an interrupted streaming request removes partially written files", async () => {
  const req = request(`${base}/api/channels/${channelId}/messages`, {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=test" },
  });
  req.on("error", () => {});
  req.write(
    '--test\r\nContent-Disposition: form-data; name="files"; filename="partial"\r\nContent-Type: text/plain\r\n\r\nabc',
  );
  await vi.waitFor(async () =>
    expect((await readdir(attachments.dir)).length).toBe(1),
  );
  req.destroy();
  await vi.waitFor(async () =>
    expect(await readdir(attachments.dir)).toEqual([]),
  );
  expect(chats.messages(channelId)).toEqual([]);
});

test("malformed multipart is refused and cleaned", async () => {
  const body =
    '--bad\r\nContent-Disposition: form-data; name="files"; filename="partial"\r\n\r\nabc';
  expect(
    (
      await upload(body, {
        "content-type": "multipart/form-data; boundary=bad",
      })
    ).status,
  ).toBe(400);
  expect(await readdir(attachments.dir)).toEqual([]);
});

test("sanitizes invalid media types and Windows paths from raw part headers", async () => {
  const body =
    '--raw\r\nContent-Disposition: form-data; name="files"; filename="C:\\tmp\\safe.txt"\r\nContent-Type: invalid@@type\r\n\r\nabc\r\n--raw--\r\n';
  expect(
    (
      await upload(body, {
        "content-type": "multipart/form-data; boundary=raw",
      })
    ).status,
  ).toBe(202);
  expect(chats.messages(channelId)[0].attachments![0]).toMatchObject({
    filename: "safe.txt",
    mediaType: "application/octet-stream",
    size: 3,
  });
});

test("multipart files are streamed beyond the JSON body limit", async () => {
  await server.close();
  await reactions.stop();
  chats.stop();
  board.stop();
  await boot(2 * 1024 * 1024);
  const bytes = "x".repeat(1024 * 1024 + 1);
  expect((await upload(form(["large.txt"], bytes))).status).toBe(202);
  const attachment = chats.messages(channelId)[0].attachments![0];
  expect(attachment.size).toBe(bytes.length);
  expect(await (await download(attachment.attachmentId)).text()).toBe(bytes);
});

test("caps long names and accepts empty files", async () => {
  expect((await upload(form(["x".repeat(300)], ""))).status).toBe(202);
  const attachment = chats.messages(channelId)[0].attachments![0];
  expect(attachment.filename).toHaveLength(255);
  expect(attachment.size).toBe(0);
  expect(await (await download(attachment.attachmentId)).text()).toBe("");
});

test("binary file parts without filenames receive a safe default name", async () => {
  const body =
    '--raw\r\nContent-Disposition: form-data; name="files"\r\nContent-Type: application/octet-stream\r\n\r\nabc\r\n--raw--\r\n';
  expect(
    (
      await upload(body, {
        "content-type": "multipart/form-data; boundary=raw",
      })
    ).status,
  ).toBe(202);
  expect(chats.messages(channelId)[0].attachments![0].filename).toBe(
    "attachment",
  );
});

test.each([
  [
    "file size",
    '--cap\r\nContent-Disposition: form-data; name="files"; filename="big"\r\n\r\n123456789',
  ],
  [
    "file count",
    ["one", "two", "three"]
      .map(
        (name) =>
          `--cap\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\n\r\nx\r\n`,
      )
      .join(""),
  ],
  ["part count", "--cap\r\nContent-Disposition: inline\r\n\r\nx\r\n".repeat(6)],
])(
  "stops an unfinished upload as soon as it exceeds the %s limit",
  async (_limit, body) => {
    let result: number | string | undefined;
    const req = request(`${base}/api/channels/${channelId}/messages`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=cap" },
    });
    req.on("response", (res) => {
      result = res.statusCode;
      res.resume();
    });
    req.on("error", (error: NodeJS.ErrnoException) => {
      result = error.code;
    });
    try {
      req.write(body);
      await vi.waitFor(() => expect(result).toBe(413));
      expect(req.writableEnded).toBe(false);
      await vi.waitFor(async () =>
        expect(await readdir(attachments.dir)).toEqual([]),
      );
      expect(chats.messages(channelId)).toEqual([]);
    } finally {
      req.destroy();
      await vi.waitFor(async () =>
        expect(await readdir(attachments.dir)).toEqual([]),
      );
    }
  },
);

test("HTTP waits leave out paths and URLs, which only the bot's form of a message adds", async () => {
  await upload(form());
  const message = chats.messages(channelId)[0];
  vi.spyOn(chats, "wait").mockResolvedValue({ message });
  const waited = await (
    await fetch(`${base}/api/channels/${channelId}/wait`)
  ).json();
  expect(waited.message).toEqual(message);
  expect(waited.message.attachments[0]).not.toHaveProperty("path");
  expect(waited.message.attachments[0]).not.toHaveProperty("url");
  const forBot = chats.forBot(message).attachments![0];
  expect(forBot.path).toBe(
    attachments.path(message.attachments![0].attachmentId),
  );
  expect(await readFile(forBot.path, "utf8")).toBe("hello");
  expect(await (await fetch(forBot.url!)).text()).toBe("hello");
  expect(chats.messages(channelId)[0]).toEqual(waited.message);
});

const uploadAlone = (body: BodyInit) =>
  fetch(`${base}/api/attachments`, { method: "POST", body });

test("stores files for a later message without a message of their own", async () => {
  const response = await uploadAlone(form());
  expect(response.status).toBe(201);
  const {
    attachments: [file],
  } = (await response.json()) as { attachments: Attachment[] };
  expect(file).toMatchObject({
    filename: "note.txt",
    size: 5,
    mediaType: "text/plain",
  });
  expect(chats.messages(channelId)).toEqual([]);
  expect(received).not.toHaveBeenCalled();

  await chats.receive(channelId, "here it is", { attachments: [file!] });
  expect(await (await download(file!.attachmentId)).text()).toBe("hello");
});

test("refuses an upload without files", async () => {
  expect((await uploadAlone(form([]))).status).toBe(400);
});

test("sweeps a stored file no message carried when the server restarts", async () => {
  await uploadAlone(form());
  await server.close();
  await reactions.stop();
  chats.stop();
  board.stop();
  await boot();
  expect(await readdir(attachments.dir)).toEqual([]);
});

test("a process that hosts no bots keeps the files and sends the message for the bots' process, which reads the files back", async () => {
  const elsewhere = new ChatService({
    log,
    board,
    attachments,
    bots: bots!,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  const api = createStelisServer({
    log,
    chats: elsewhere,
    attachments,
    runService: {} as RunService,
  });
  try {
    const url = `http://127.0.0.1:${await api.listen(0)}`;
    const response = await fetch(`${url}/api/channels/${channelId}/messages`, {
      method: "POST",
      body: form(),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ status: "pending" });
    const sent = store.committed.find(
      (row) => row.type === SendChannelMessage.name,
    )!;
    const [file] = (sent.payload as { attachments: Attachment[] }).attachments;
    expect(sent.payload).toMatchObject({ channelId, content: "" });
    const fetched = await fetch(`${url}/api/attachments/${file!.attachmentId}`);
    expect(await fetched.text()).toBe("hello");
  } finally {
    await api.close();
  }
});
