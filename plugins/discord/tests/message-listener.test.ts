import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Routes } from "@discordjs/core";
import { REST } from "@discordjs/rest";
import { WebSocketServer, type WebSocket } from "ws";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  buildCommandRegistry,
  buildEventRegistry,
  EventLog,
  Started,
  stelisEvents,
  ReactionRouter,
  type HandlerContext,
  type HandlerDef,
  type PendingCommand,
} from "stelisjs";
import { MemoryStore, testLog } from "stelisjs/testing";
import { FileAttachmentStore } from "../../../stelis/dist/adapters/fs/attachment-store.js";
import { PluginSettings } from "../../../stelis/src/core/plugins/plugin-settings.js";
import { createLogGetState } from "../../../stelis/src/core/events/get-state.js";
import { createDiscordPlugin, FetchMessages, MessageReceived } from "../config.js";
import { memoryTokens, remote } from "./helpers.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()!();
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function message(id = "100", author = "8", bot = false) {
  return {
    id,
    channel_id: "42",
    author: { id: author, bot },
    content: "hello",
    timestamp: "2026-09-20T10:00:00Z",
  };
}

async function messageServer(closeCode?: number, sendReady = true) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  const packets: { op: number; d: any }[] = [];
  let sequence = 0;
  const dispatch = (type: string, data: unknown) =>
    sockets.at(-1)!.send(JSON.stringify({ op: 0, t: type, s: ++sequence, d: data }));
  server.on("connection", (socket) => {
    sockets.push(socket);
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1000 } }));
    socket.on("message", (data) => {
      const packet = JSON.parse(data.toString());
      packets.push(packet);
      if (packet.op === 1) {
        socket.send(JSON.stringify({ op: 11, d: null }));
      }
      if (packet.op === 2) {
        if (closeCode) {
          socket.close(closeCode);
          return;
        }
        if (sendReady) {
          dispatch("READY", { user: { id: "7" }, session_id: "session", resume_gateway_url: url });
        }
      }
      if (packet.op === 6) {
        dispatch("RESUMED", {});
      }
    });
  });
  const get = REST.prototype.get;
  vi.spyOn(REST.prototype, "get").mockImplementation(function (this: unknown, route, options) {
    if (route === Routes.gatewayBot()) {
      return Promise.resolve({
        url,
        shards: 1,
        session_start_limit: {
          total: 1000,
          remaining: 1000,
          reset_after: 60_000,
          max_concurrency: 1,
        },
      });
    }
    return get.call(this, route, options);
  });
  cleanups.push(async () => {
    for (const socket of sockets) {
      socket.terminate();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    sockets,
    packets,
    dispatch,
    ready: () => vi.waitFor(() => expect(packets.some((packet) => packet.op === 2)).toBe(true)),
  };
}

async function system(
  plugin = createDiscordPlugin({ token: "test-token" }),
  store = new MemoryStore(),
  attachments?: FileAttachmentStore,
  secrets = memoryTokens(),
) {
  const log = new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, ...plugin.events }),
    commands: buildCommandRegistry(plugin.commands),
    secrets,
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const router = new ReactionRouter({
    attachments,
    log,
    processManagers: plugin.processManagers,
    handlers: plugin.handlers,
    executor: { run: vi.fn(), kill: vi.fn() },
    warn,
  });
  cleanups.push(() => router.stop());
  await router.start();
  await log.append(Started.create({}), { origin: "stelis" });
  const received = () => Array.fromAsync(log.read({ types: [MessageReceived.name] }));
  const context: HandlerContext = {
    getState: createLogGetState(log),
    log: () => {},
    emit: async (pending) => (await log.append(pending, { origin: "test" }))[0]!,
    sendCommand: (async (pending: PendingCommand, options?: { await?: boolean }) => {
      const [command] = await log.append(pending, { origin: "test" });
      return options?.await === false ? command! : router.awaitCommand(command!, context.signal);
    }) as HandlerContext["sendCommand"],
    runs: { succeed: vi.fn(), fail: vi.fn() },
    kill: vi.fn(),
    signal: new AbortController().signal,
    execute: vi.fn(),
  };
  const listener = () => router.snapshot().find((i) => i.name === "listenForMessages");
  const fetchMessages = plugin.handlers.find(
    (def): def is HandlerDef => def.trigger.name === FetchMessages.name,
  )!;
  return { plugin, log, warn, router, received, context, listener, fetchMessages };
}

test("starts the message listener using the latest stored settings event", async () => {
  const connection = await messageServer();
  const plugin = createDiscordPlugin({ token: "option-token" });
  const store = new MemoryStore();
  const secrets = memoryTokens();
  const log = new EventLog({ store, registry: buildEventRegistry(plugin.events), secrets });
  const settings = new PluginSettings([plugin], log);
  await settings.save("discord", { values: { token: "old-token" } });
  await settings.save("discord", { values: { token: "stored-token" } });
  await system(createDiscordPlugin({ token: "option-token" }), store, undefined, secrets);
  await connection.ready();
  expect(connection.packets.find((packet) => packet.op === 2)?.d.token).toBe("stored-token");
});

test("saving settings closes the old connection and listens with the new token", async () => {
  const connection = await messageServer();
  const sweepers = [
    vi.spyOn(REST.prototype, "clearHashSweeper"),
    vi.spyOn(REST.prototype, "clearHandlerSweeper"),
  ];
  const { plugin, log, router, received } = await system();
  await connection.ready();
  const oldSocket = connection.sockets[0];
  const closedBeforeReplacement: boolean[] = [];
  oldSocket.on("close", () => closedBeforeReplacement.push(connection.sockets.length === 1));
  await new PluginSettings([plugin], log).save("discord", {
    values: { token: "replacement-token" },
  });
  await vi.waitFor(() => expect(connection.packets.filter((p) => p.op === 2)).toHaveLength(2));
  expect(connection.packets.filter((p) => p.op === 2).map((p) => p.d.token)).toEqual([
    "test-token",
    "replacement-token",
  ]);
  expect(oldSocket.readyState).toBe(3);
  expect(closedBeforeReplacement).toEqual([true]);
  const listeners = router.snapshot().filter((i) => i.name === "listenForMessages");
  expect(listeners.filter((i) => i.status === "running")).toHaveLength(1);
  expect(listeners.filter((i) => i.status === "cancelled")).toHaveLength(1);
  for (const sweeper of sweepers) {
    expect(sweeper).not.toHaveBeenCalled();
  }
  connection.dispatch("MESSAGE_CREATE", message("103"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(1));
});

test("saving the first token enables a listener that started without credentials", async () => {
  vi.stubEnv("DISCORD_BOT_TOKEN", "");
  const connection = await messageServer();
  const { listener, plugin, log, router, received } = await system(createDiscordPlugin());
  await vi.waitFor(() => expect(listener()?.status).toBe("done"));
  expect(connection.sockets).toHaveLength(0);
  await new PluginSettings([plugin], log).save("discord", { values: { token: "first-token" } });
  await connection.ready();
  expect(connection.packets.find((p) => p.op === 2)?.d.token).toBe("first-token");
  connection.dispatch("MESSAGE_CREATE", message());
  await vi.waitFor(async () => expect(await received()).toHaveLength(1));
});

test("receives DMs and guild messages automatically, including other bots and itself", async () => {
  const connection = await messageServer();
  const { received } = await system();
  await connection.ready();
  expect(connection.packets.find((packet) => packet.op === 2)?.d).toMatchObject({
    token: "test-token",
    intents: (1 << 9) | (1 << 12) | (1 << 15),
  });
  connection.dispatch("MESSAGE_CREATE", message("100"));
  connection.dispatch("MESSAGE_CREATE", { ...message("101", "9", true), guild_id: "88" });
  connection.dispatch("MESSAGE_CREATE", message("102", "7", true));
  await vi.waitFor(async () => expect(await received()).toHaveLength(3));
  expect((await received()).map((event) => event.payload)).toMatchObject([
    { messageId: "100", content: "hello", authorIsBot: false },
    { messageId: "101", content: "hello", authorIsBot: true },
    { messageId: "102", content: "hello", authorIsBot: true },
  ]);
  expect((await received())[0].origin).toBe("handler:discord.ImportMessage");
  await vi.waitFor(() => expect(connection.packets.some((packet) => packet.op === 1)).toBe(true), {
    timeout: 2000,
  });
});

test("resumes after disconnects and deduplicates replayed messages against the log", async () => {
  const connection = await messageServer();
  const { received } = await system();
  await connection.ready();
  connection.dispatch("MESSAGE_CREATE", message());
  await vi.waitFor(async () => expect(await received()).toHaveLength(1));
  connection.sockets[0].terminate();
  await vi.waitFor(() => expect(connection.packets.some((packet) => packet.op === 6)).toBe(true), {
    timeout: 4000,
  });
  const resume = connection.packets.find((packet) => packet.op === 6)!;
  expect(resume.d).toMatchObject({ session_id: "session", seq: 2 });
  connection.dispatch("MESSAGE_CREATE", message());
  connection.dispatch("MESSAGE_CREATE", message("101"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(2));
  expect((await received()).map((event) => (event.payload as any).messageId)).toEqual([
    "100",
    "101",
  ]);
});

test("shutdown during reconnect does not leave a new connection behind", async () => {
  const connection = await messageServer();
  const { router, warn } = await system();
  await connection.ready();
  connection.sockets[0].terminate();
  await vi.waitFor(() =>
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reconnecting")),
  );
  await router.stop();
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(connection.sockets.every((socket) => socket.readyState === 3)).toBe(true);
});

test("concurrent live delivery and history import record a message only once", async () => {
  const connection = await messageServer();
  const { received, fetchMessages, context } = await system();
  await connection.ready();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([message()])),
  );
  connection.dispatch("MESSAGE_CREATE", message());
  await fetchMessages.handler(testLog()(FetchMessages.create({ channelId: "42" })), context);
  connection.dispatch("MESSAGE_CREATE", message("101"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(2));
  expect(
    (await received()).filter((event) => (event.payload as any).messageId === "100"),
  ).toHaveLength(1);
});

test("retries a failed log append before processing later messages", async () => {
  const connection = await messageServer();
  const { received, log, warn } = await system();
  await connection.ready();
  vi.spyOn(log, "append").mockRejectedValueOnce(new Error("database unavailable"));
  connection.dispatch("MESSAGE_CREATE", message("100"));
  connection.dispatch("MESSAGE_CREATE", message("101"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(2), { timeout: 2500 });
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("retrying: database unavailable"));
  expect((await received()).map((event) => (event.payload as any).messageId)).toEqual([
    "100",
    "101",
  ]);
});

test("a rejected import command is retried without losing later messages", async () => {
  const connection = await messageServer();
  const { received, log, warn } = await system();
  await connection.ready();
  const append = log.append.bind(log);
  let failed = false;
  vi.spyOn(log, "append").mockImplementation(async (pending, metadata) => {
    if (!Array.isArray(pending) && pending.type === MessageReceived.name && !failed) {
      failed = true;
      throw new Error("receipt append unavailable");
    }
    return append(pending, metadata);
  });
  connection.dispatch("MESSAGE_CREATE", message("100"));
  connection.dispatch("MESSAGE_CREATE", message("101"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(2), { timeout: 2500 });
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining("retrying: receipt append unavailable"),
  );
  const commands = await Array.fromAsync(
    log.read({ kinds: ["command"], types: ["discord.ImportMessage"] }),
  );
  expect(commands.map((command) => (command.payload as { messageId: string }).messageId)).toEqual([
    "100",
    "100",
    "101",
  ]);
  expect((await received()).map((event) => event.causationId)).toEqual([
    commands[1].id,
    commands[2].id,
  ]);
});

test("shutdown closes the connection and prevents reconnects or further appends", async () => {
  const connection = await messageServer();
  const { router, received } = await system();
  await connection.ready();
  await router.stop();
  await vi.waitFor(() => expect(connection.sockets[0].readyState).toBe(3));
  expect(connection.sockets).toHaveLength(1);
  expect(await received()).toEqual([]);
});

test("shutdown does not wait for Discord to finish identifying the connection", async () => {
  const connection = await messageServer(undefined, false);
  const { listener, router } = await system();
  await connection.ready();
  await router.stop();
  await vi.waitFor(() => expect(connection.sockets[0].readyState).toBe(3));
  expect(listener()?.status).toBe("abandoned");
});

test("shutdown during connection discovery prevents a late connection", async () => {
  const connection = await messageServer();
  const discovery = Promise.withResolvers<any>();
  const originalGet = vi.mocked(REST.prototype.get).getMockImplementation()!;
  vi.mocked(REST.prototype.get).mockImplementation(() => discovery.promise);
  const { listener, router } = await system();
  await vi.waitFor(() => expect(REST.prototype.get).toHaveBeenCalled());
  const stopping = router.stop();
  discovery.resolve(await originalGet.call(new REST(), "/gateway/bot"));
  await stopping;
  expect(connection.sockets).toHaveLength(0);
  expect(listener()?.status).toBe("abandoned");
});

test("shutdown cancels a pending import retry", async () => {
  const connection = await messageServer();
  const { router, log, warn } = await system();
  await connection.ready();
  const append = vi.spyOn(log, "append").mockRejectedValue(new Error("database unavailable"));
  connection.dispatch("MESSAGE_CREATE", message());
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("retrying")));
  await router.stop();
  expect(append).toHaveBeenCalledTimes(1);
});

test("malformed message payloads are reported without stopping delivery", async () => {
  const connection = await messageServer();
  const { received, warn } = await system();
  await connection.ready();
  connection.dispatch("MESSAGE_CREATE", { id: "invalid" });
  connection.dispatch("MESSAGE_CREATE", message());
  await vi.waitFor(async () => expect(await received()).toHaveLength(1));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid MESSAGE_CREATE"));
});

test("invalid intents fail the listener and clean up the connection", async () => {
  const connection = await messageServer(4014);
  const { listener, router } = await system();
  await vi.waitFor(() =>
    expect(listener()).toMatchObject({
      name: "listenForMessages",
      status: "failed",
      error: expect.stringContaining("Discord message listener failed"),
    }),
  );
  await vi.waitFor(() => expect(connection.sockets[0].readyState).toBe(3));
});

test("missing credentials warns without connecting and leaves commands available", async () => {
  vi.stubEnv("DISCORD_BOT_TOKEN", "");
  const request = vi.spyOn(REST.prototype, "get");
  const { listener, router, warn, plugin } = await system(createDiscordPlugin());
  await vi.waitFor(() => expect(listener()?.status).toBe("done"));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("DISCORD_BOT_TOKEN"));
  await router.stop();
  expect(plugin.commands.SendMessage).toBeDefined();
  expect(request).not.toHaveBeenCalled();
});

test("live and fetched attachment messages share one download and failed imports move on", async () => {
  const dir = await mkdtemp(join(tmpdir(), "discord-live-files-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const attachments = new FileAttachmentStore(dir, { dir: "uploads" });
  const connection = await messageServer();
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => new Response("bytes"));
  vi.stubGlobal("fetch", fetchMock);
  const { fetchMessages, context, received, warn } = await system(
    undefined,
    undefined,
    attachments,
  );
  await connection.ready();
  const file = remote();
  const withFiles = { ...message("100"), content: "", attachments: [file] };
  connection.dispatch("MESSAGE_CREATE", withFiles);
  await vi.waitFor(async () => expect(await received()).toHaveLength(1));
  fetchMock.mockResolvedValueOnce(
    Response.json([withFiles, { ...message("101"), attachments: [file] }]),
  );
  await fetchMessages.handler(testLog()(FetchMessages.create({ channelId: "42" })), context);
  expect(await received()).toHaveLength(2);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  for (const event of await received()) {
    const attachment = (event.payload as any).attachments[0];
    expect(await readFile(attachments.path(attachment.attachmentId), "utf8")).toBe("bytes");
  }
  connection.dispatch("MESSAGE_CREATE", {
    ...message("102"),
    attachments: [{ ...file, url: "https://evil.com" }],
  });
  connection.dispatch("MESSAGE_CREATE", message("103"));
  await vi.waitFor(async () => expect(await received()).toHaveLength(3));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("attachment import failed"));
  expect(await readdir(attachments.dir)).toHaveLength(2);
});
