import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
import {
  BotSessionHost,
  type BotSessionLog,
} from "../services/bot-session-host.js";
import {
  defineBot,
  type BotDef,
  type BotSession,
  type ChannelMessage,
} from "../definitions/bot.js";
import type { ChannelState } from "../projections/channel-fold.js";
import type { BotSessionEntry } from "../projections/bot-sessions.js";
import type { RunState } from "../../runs/projections/run-fold.js";
import type { AgentsConfig } from "../../config/definitions/agents.js";
import type { FolderMcp } from "../../sessions/definitions/session.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";

const hosts: BotSessionHost[] = [];
let processes: FakeProcessHost;
beforeEach(() => {
  processes = new FakeProcessHost();
});
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
  vi.restoreAllMocks();
});

const message = (
  content: string,
  extra: Partial<ChannelMessage> = {},
): ChannelMessage => ({
  channelId: "chat",
  messageId: content,
  authorId: "user",
  mentions: [],
  content,
  at: new Date().toISOString(),
  ...extra,
});

async function start(
  bots: BotDef[],
  {
    runs = [],
    directoryExists,
    agents,
    folderMcp,
  }: {
    runs?: RunState[];
    directoryExists?: (path: string) => boolean;
    agents?: AgentsConfig;
    folderMcp?: (folder: string) => FolderMcp | undefined;
  } = {},
) {
  const channel: ChannelState = {
    channelId: "chat",
    name: "Chat",
    bots: bots.map(({ id }) => ({ bot: id, notify: "all" as const })),
    direct: false,
    public: false,
    openedAt: new Date(),
    openedPosition: 1,
    messages: [],
  };
  const lookup = new Map(bots.map((bot) => [bot.id, bot]));
  const sessions = new Map<string, Map<string, BotSessionEntry>>();
  const sessionLog = {
    started: vi.fn<BotSessionLog["started"]>(async ({ tags }) => {
      const { bot, channelId, sessionId, lastMessageId, cwd } = tags;
      if (sessionId === undefined) {
        return;
      }
      const entries = sessions.get(channelId) ?? new Map();
      const previous = entries.get(bot);
      entries.set(bot, {
        sessionId,
        turns: previous?.sessionId === sessionId ? previous.turns + 1 : 1,
        ...(lastMessageId === undefined
          ? {}
          : { lastSeenMessageId: lastMessageId }),
        ...(cwd === undefined ? {} : { cwd }),
      });
      sessions.set(channelId, entries);
    }),
    succeeded: vi.fn(async () => {}),
    failed: vi.fn(async () => {}),
  };
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: lookup,
    channels: {
      get: (id) => (id === "chat" ? channel : undefined),
      forBot: () => [channel],
      session: (bot, channelId) => sessions.get(channelId)?.get(bot),
      eventIdOf: (id) => id,
    },
    runBoard: {
      get: (id) => runs.find((run) => run.runId === id),
      all: () => runs,
    },
    ...(directoryExists === undefined ? {} : { directoryExists }),
    ...(agents === undefined ? {} : { agents }),
    ...(folderMcp === undefined ? {} : { folderMcp }),
    sessionLog,
  });
  hosts.push(host);
  await host.start("http://localhost:1234");
  const receive = (each: ChannelMessage, bot = bots[0]!.id) => {
    if (!channel.messages.includes(each)) {
      channel.messages = [...channel.messages, each];
    }
    host.received(bot, each);
  };
  const post = (each: ChannelMessage) => {
    channel.messages = [...channel.messages, each];
  };
  const reset = (key = "chat") => sessions.delete(key);
  const replace = (bot: BotDef) => lookup.set(bot.id, bot);
  return { host, sessionLog, receive, post, reset, replace };
}

async function idle(host: BotSessionHost) {
  await vi.waitFor(() =>
    expect(host.snapshot().every((run) => run.status === "exited")).toBe(true),
  );
}

function recording(spec: Partial<Parameters<typeof defineBot>[0]> = {}) {
  const sessions: BotSession[] = [];
  const bot = defineBot({
    id: "helper",
    name: "Helper",
    instructions: "Be brief.",
    newSession: (session) => {
      sessions.push(session);
      return `new ${session.runId}`;
    },
    ...spec,
  });
  return { bot, sessions };
}

describe("a session per batch of notifications", () => {
  test("messages that arrive while a session runs go to the next session as one batch", async () => {
    const { bot, sessions } = recording();
    const { host, receive } = await start([bot]);
    processes.script = () => undefined;
    receive(message("first"));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(1));
    receive(message("second"));
    receive(message("third"));
    expect(host.status("chat")).toMatchObject({
      queued: 2,
      queuedMessageIds: ["second", "third"],
    });
    processes.processes[0]!.exit(0);
    await vi.waitFor(() => expect(processes.processes).toHaveLength(2));
    processes.processes[1]!.exit(0);
    await idle(host);

    expect(host.startedWith(sessions[1]!.runId).map((m) => m.content)).toEqual([
      "second",
      "third",
    ]);
    expect(sessions[1]!.prompt).toContain(
      'new messages in channel chat\n    from:user (message "second") second\n    from:user (message "third") third',
    );
    expect(processes.specs.map((spec) => spec.command)).toEqual(
      sessions.map(({ runId }) => `new ${runId}`),
    );
  });

  test("records a preparation failure without spawning and starts the queued session", async () => {
    let attempts = 0;
    const bot = defineBot({
      id: "helper",
      name: "Helper",
      newSession: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("preparation failed");
        }
        return "true";
      },
    });
    const { host, sessionLog } = await start([bot]);
    host.received("helper", message("first"));
    host.received("helper", message("second"));
    await vi.waitFor(() =>
      expect(sessionLog.succeeded).toHaveBeenCalledTimes(1),
    );
    await idle(host);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason: "The session could not be prepared: preparation failed",
    });
    expect(sessionLog.started.mock.calls[0]![0].tags).not.toHaveProperty(
      "sessionId",
    );
    expect(processes.specs).toHaveLength(1);
  });
});

describe("resuming a bot's session", () => {
  test("a later notification resumes the session with only what is new; RunStarted records it", async () => {
    const { bot, sessions } = recording();
    const { host, receive, post, sessionLog } = await start([bot]);
    receive(message("first"));
    await idle(host);
    post(message("answer", { authorId: "helper" }));
    post(message("aside", { authorId: "other-bot" }));
    receive(message("second"));
    await idle(host);

    const [first, second] = sessions;
    expect(first!.resume).toBeUndefined();
    expect(
      first!.prompt.startsWith("Be brief.\n\nnew messages in channel chat"),
    ).toBe(true);
    expect(second!.resume).toBe(first!.runId);
    expect(second!.prompt).toBe(
      [
        'new messages in channel chat\n    from:user (message "second") second',
        "since your last turn in channel chat (capped at 5kb)\n    from:other-bot aside",
        'reply in the channel with sendMessage("chat", message)',
      ].join("\n\n"),
    );
    expect(sessionLog.started.mock.calls.map(([run]) => run.tags)).toEqual([
      expect.objectContaining({
        bot: "helper",
        channelId: "chat",
        sessionId: first!.runId,
        lastMessageId: "first",
      }),
      expect.objectContaining({
        sessionId: first!.runId,
        lastMessageId: "second",
      }),
    ]);
  });

  test("after maxTurns sessions, or once the entry is removed, the next notification starts a new session", async () => {
    const { bot, sessions } = recording({ maxTurns: 2 });
    const { host, receive, reset } = await start([bot]);
    for (const content of ["one", "two", "three", "four"]) {
      receive(message(content));
      await idle(host);
    }
    reset();
    receive(message("five"));
    await idle(host);

    expect(sessions.map(({ resume }) => resume)).toEqual([
      undefined,
      sessions[0]!.runId,
      undefined,
      sessions[2]!.runId,
      undefined,
    ]);
  });

  test("each bot keeps its own session in a channel", async () => {
    const helper = recording();
    const router = recording({ id: "router" });
    const { host, receive } = await start([helper.bot, router.bot]);
    receive(message("root"));
    await idle(host);
    receive(message("root"), "router");
    await idle(host);
    receive(message("again"));
    await idle(host);

    expect(helper.sessions.map(({ resume }) => resume)).toEqual([
      undefined,
      helper.sessions[0]!.runId,
    ]);
    expect(router.sessions[0]!.resume).toBeUndefined();
  });
});

describe("conversations", () => {
  test("each bot runs beside the others; stopping a channel stops every bot in it", async () => {
    const helper = recording();
    const router = recording({ id: "router" });
    const { host, receive, sessionLog } = await start([helper.bot, router.bot]);
    processes.script = () => undefined;
    receive(message("a"));
    receive(message("a"), "router");
    await vi.waitFor(() => expect(processes.processes).toHaveLength(2));
    expect(sessionLog.started.mock.calls.map(([run]) => run.tags.bot)).toEqual([
      "helper",
      "router",
    ]);

    expect(host.stopSession("chat")).toBe(true);
    await vi.waitFor(() => expect(host.status("chat").running).toBeUndefined());
    expect(sessionLog.failed).toHaveBeenCalledTimes(2);
  });

  test("done ends the running session it names", async () => {
    const { bot } = recording();
    const { host, receive, sessionLog } = await start([bot]);
    processes.script = () => undefined;
    receive(message("first"));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(1));
    const runId = host.status("chat").running!;
    expect(host.done("other")).toBe(false);
    expect(host.done(runId)).toBe(true);
    processes.processes[0]!.exit(143);
    await idle(host);
    expect(sessionLog.succeeded).toHaveBeenCalledWith(runId, {
      exitCode: 143,
      done: true,
    });
  });
});

describe("a bot's folder", () => {
  test("the bot's sessions run in its folder, in place of their agent's directory", async () => {
    const { bot, sessions } = recording({ agent: "claude", folder: "/work" });
    const { host, receive, sessionLog } = await start([bot], {
      directoryExists: () => true,
      agents: { claude: { cwd: "/target" } },
    });
    receive(message("root"));
    await idle(host);
    receive(message("again"));
    await idle(host);

    expect(sessions.map(({ cwd }) => cwd)).toEqual(["/work", "/work"]);
    expect(processes.specs.map(({ cwd }) => cwd)).toEqual(["/work", "/work"]);
    expect(sessionLog.started.mock.calls[1]![0].tags.cwd).toBe("/work");
  });

  test("a session reaches stelis by its agent's host", async () => {
    const { bot } = recording({ agent: "claude", folder: "/work" });
    const { host, receive } = await start([bot], {
      directoryExists: () => true,
      agents: { claude: { host: "host.box.internal" } },
    });
    receive(message("root"));
    await idle(host);

    expect(processes.specs[0]!.vars["STELIS_URL"]).toBe(
      "http://host.box.internal:1234",
    );
  });

  test("a session starts once its agent has prepared its folder, and fails its run with the reason when that fails", async () => {
    const { bot } = recording({ agent: "claude", folder: "/work" });
    const prepare = vi.fn(async () => {});
    const { host, receive, sessionLog } = await start([bot], {
      directoryExists: () => true,
      agents: { claude: { prepare } },
    });
    receive(message("root"));
    await idle(host);

    expect(prepare).toHaveBeenCalledWith({ cwd: "/work" });
    expect(processes.specs).toHaveLength(1);

    prepare.mockRejectedValueOnce(new Error("no sandbox"));
    receive(message("next"));
    await idle(host);

    expect(processes.specs).toHaveLength(1);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason: "The session could not be prepared: no sandbox",
    });
  });

  test("a session whose folder is missing fails its run with that reason", async () => {
    const { bot } = recording({ folder: "/gone" });
    const { host, receive, sessionLog } = await start([bot], {
      directoryExists: () => false,
    });
    receive(message("root"));
    await idle(host);

    expect(processes.specs).toHaveLength(0);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason:
        'The session could not be prepared: The bot\'s folder "/gone" does not exist.',
    });
  });

  test("a session in another folder than the last one starts a new conversation, and the next one resumes it", async () => {
    const { bot, sessions } = recording({ agent: "claude", folder: "/a" });
    const { host, receive, replace } = await start([bot], {
      directoryExists: () => true,
    });
    receive(message("one"));
    await idle(host);
    receive(message("two"));
    await idle(host);
    replace({ ...bot, folder: "/b" });
    receive(message("three"));
    await idle(host);
    receive(message("four"));
    await idle(host);

    expect(sessions.map(({ cwd, resume }) => [cwd, resume])).toEqual([
      ["/a", undefined],
      ["/a", sessions[0]!.runId],
      ["/b", undefined],
      ["/b", sessions[2]!.runId],
    ]);
  });

  test("a bot without a folder whose agent has no directory fails its run, and never runs in the project", async () => {
    const { bot } = recording({ agent: "claude" });
    const { host, receive, sessionLog } = await start([bot], {
      agents: { claude: {} },
    });
    receive(message("root"));
    await idle(host);

    expect(processes.specs).toHaveLength(0);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason:
        'The session could not be prepared: Bot "helper" has no folder to work in, and agents.claude has no cwd.',
    });
  });

  test("a session of a bot with an agent gets the MCP servers of its folder, read as each session starts", async () => {
    const { bot, sessions } = recording({ agent: "claude", folder: "/work" });
    let servers: FolderMcp | undefined;
    const folderMcp = vi.fn((_folder: string) => servers);
    const { host, receive } = await start([bot], { folderMcp });
    receive(message("root"));
    await idle(host);
    servers = { config: "/work/.mcp.json", allowedTools: ["mcp__playwright"] };
    receive(message("again"));
    await idle(host);

    expect(folderMcp.mock.calls).toEqual([["/work"], ["/work"]]);
    expect(sessions.map((session) => session.folderMcp)).toEqual([
      undefined,
      servers,
    ]);
    expect(sessions[1]!.resume).toBe(sessions[0]!.runId);
  });

  test("a bot without an agent gets no MCP servers from its folder", async () => {
    const { bot, sessions } = recording({ folder: "/work" });
    const folderMcp = vi.fn(() => ({ config: "x", allowedTools: [] }));
    const { host, receive } = await start([bot], { folderMcp });
    receive(message("root"));
    await idle(host);

    expect(folderMcp).not.toHaveBeenCalled();
    expect(sessions[0]!.folderMcp).toBeUndefined();
  });

  test("a folder whose MCP servers cannot be read fails the run with the reason", async () => {
    const { bot } = recording({ agent: "claude", folder: "/work" });
    const { host, receive, sessionLog } = await start([bot], {
      folderMcp: () => {
        throw new Error("/work/.mcp.json is not valid JSON: Unexpected end");
      },
    });
    receive(message("root"));
    await idle(host);

    expect(processes.specs).toHaveLength(0);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason:
        "The session could not be prepared: /work/.mcp.json is not valid JSON: Unexpected end",
    });
  });

  test("messages handed over together start one session", async () => {
    const { bot, sessions } = recording();
    const { host, post } = await start([bot]);
    const first = message("first");
    const second = message("second");
    post(first);
    post(second);
    host.received(bot.id, first, second);
    await idle(host);

    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.prompt).toContain("second");
  });
});

describe("an agent's directory", () => {
  test("a session runs in its agent's directory when the bot has no folder", async () => {
    const { bot, sessions } = recording({ agent: "claude" });
    const { host, receive, sessionLog } = await start([bot], {
      directoryExists: () => true,
      agents: { claude: { cwd: "target" } },
    });
    receive(message("root"));
    await idle(host);

    expect(sessions.map(({ cwd }) => cwd)).toEqual(["target"]);
    expect(processes.specs.map(({ cwd }) => cwd)).toEqual(["target"]);
    expect(sessionLog.started.mock.calls.map(([{ tags }]) => tags.cwd)).toEqual(
      ["target"],
    );
  });

  test("a session gets what the config says for its bot's agent", async () => {
    const claude = { cwd: "search", allowedTools: ["mcp__jobs"] };
    const { bot, sessions } = recording({ agent: "claude" });
    const { host, receive } = await start([bot], {
      directoryExists: () => true,
      agents: { claude },
    });
    receive(message("root"));
    await idle(host);

    expect(sessions).toMatchObject([{ cwd: "search", agent: claude }]);
  });

  test("a bot without an agent gets nothing from the config's agents", async () => {
    const { bot, sessions } = recording();
    const { host, receive } = await start([bot], {
      directoryExists: () => true,
      agents: { claude: { cwd: "search" } },
    });
    receive(message("root"));
    await idle(host);

    expect(sessions.map(({ cwd, agent }) => [cwd, agent])).toEqual([
      [undefined, undefined],
    ]);
  });

  test("a session whose agent's directory is missing fails its run with that reason", async () => {
    const { bot } = recording({ agent: "claude" });
    const { host, receive, sessionLog } = await start([bot], {
      directoryExists: (path) => path !== "gone",
      agents: { claude: { cwd: "gone" } },
    });
    receive(message("root"));
    await idle(host);

    expect(processes.specs).toHaveLength(0);
    expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
      exitCode: 1,
      reason:
        'The session could not be prepared: The agent\'s directory "gone" does not exist.',
    });
  });
});

describe("reopening a finished session's terminal", () => {
  const run = (
    runId: string,
    status: RunState["status"],
    tags = {},
  ): RunState => ({
    runId,
    runType: BOT_SESSION_RUN_TYPE,
    status,
    tags: { bot: "helper", channelId: "chat", ...tags },
    correlationId: "chat",
    startedAt: new Date(),
    startedPosition: 0,
  });

  test("records the command at start and spawns it once the run is finished", async () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: ({ runId }) => `new ${runId}`,
      reopenTerminal: ({ runId }, config) =>
        `attach ${runId} ${JSON.stringify(config)}`,
    });
    const runs: RunState[] = [];
    const { host, receive, sessionLog } = await start([bot], { runs });
    receive(message("first"));
    await idle(host);
    const { runId, tags } = sessionLog.started.mock.calls[0]![0];
    expect(tags.reopenTerminal).toBe(`attach ${runId} {}`);
    expect(host.snapshot()).toEqual([
      expect.objectContaining({ runId, reopenable: true }),
    ]);

    runs.push(run(runId, "running", tags));
    expect(host.reopen(runId)).toBe("not-finished");
    runs[0] = run(runId, "succeeded", tags);
    processes.script = () => undefined;
    expect(host.reopen(runId)).toBeUndefined();
    expect(processes.specs.at(-1)).toMatchObject({
      command: `attach ${runId} {}`,
      vars: { STELIS_RUN_ID: "", STELIS_CHANNEL_ID: "" },
    });
    expect(host.snapshot()[0]!.status).toBe("running");
    expect(host.session(runId)).toBeUndefined();
    expect(host.status("chat").running).toBeUndefined();
    expect(host.reopen(runId)).toBe("already-open");
    processes.processes.at(-1)!.exit(0);
    await idle(host);
  });

  test("rebuilds a run this process no longer holds from its recorded tags", async () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    const runs = [
      run("kept", "failed", { reopenTerminal: "attach kept", cwd: "sub" }),
      run("plain", "succeeded"),
    ];
    const { host } = await start([bot], { runs });
    expect(host.reopen("missing")).toBe("unknown-run");
    expect(host.reopen("plain")).toBe("not-declared");
    expect(host.reopen("kept")).toBeUndefined();
    expect(processes.specs.at(-1)).toMatchObject({
      command: "attach kept",
      cwd: "sub",
    });
    await idle(host);
    expect(host.snapshot()).toEqual([
      expect.objectContaining({
        runId: "kept",
        status: "exited",
        reopenable: true,
      }),
    ]);
  });
});

describe("bot session activity", () => {
  test("shows what the running session reports until it is cleared or the session ends", async () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    const { host, receive } = await start([bot]);
    processes.script = () => undefined;
    receive(message("first"));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(1));
    const runId = host.status("chat").running!;
    const changed = vi.fn();
    host.onChange(changed);

    expect(host.activity("other", "Bash: ls")).toBe(false);
    expect(host.status("chat")).not.toHaveProperty("activity");
    expect(changed).not.toHaveBeenCalled();

    expect(host.activity(runId, "Bash: ls")).toBe(true);
    expect(host.status("chat").activity).toBe("Bash: ls");
    expect(changed).toHaveBeenCalledOnce();
    expect(host.activity(runId, undefined)).toBe(true);
    expect(host.status("chat")).not.toHaveProperty("activity");

    host.activity(runId, "Read: notes.md");
    processes.processes.at(-1)!.exit(0);
    await idle(host);
    expect(host.status("chat")).not.toHaveProperty("activity");
    expect(host.activity(runId, "late")).toBe(false);
  });
});
