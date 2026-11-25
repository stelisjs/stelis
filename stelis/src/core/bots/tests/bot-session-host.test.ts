import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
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
  type BotSessionContext,
  type ChatMessage,
} from "../definitions/bot.js";
import type { RunState } from "../../runs/projections/run-fold.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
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
  at = new Date().toISOString(),
): ChatMessage => ({
  chatId: "chat",
  messageId: content,
  from: "user",
  content,
  at,
});

async function start(
  bot: BotDef,
  history: ChatMessage[] = [],
  runs: RunState[] = [],
) {
  const sessionLog = {
    started: vi.fn<BotSessionLog["started"]>(async () => {}),
    succeeded: vi.fn(async () => {}),
    failed: vi.fn(async () => {}),
  };
  let resetAt = 0;
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: [bot],
    chats: {
      get: () => ({ bot: bot.id, messages: history, resetAt }),
      eventIdOf: (id) => id,
    },
    runBoard: {
      get: (id) => runs.find((run) => run.runId === id),
      all: () => runs,
    },
    getState: (() =>
      Promise.reject(
        new Error("These tests read no projections."),
      )) as GetState,
    sessionLog,
  });
  hosts.push(host);
  await host.start("http://localhost:1234");
  const receive = (message: ChatMessage) => {
    history.push(message);
    host.received(message);
  };
  const reset = () => {
    resetAt = history.length;
  };
  return { host, sessionLog, receive, reset };
}

async function idle(host: BotSessionHost) {
  await vi.waitFor(() =>
    expect(host.snapshot().every((run) => run.status === "exited")).toBe(true),
  );
}

describe("bot session preparation", () => {
  test("returns and formats every pending message assigned to the session in arrival order", async () => {
    const contexts: BotSessionContext[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bot = defineBot({
      id: "helper",
      name: "Display name",
      state: async (session) => {
        contexts.push(session);
        await gate;
        return {};
      },
      newSession: "true",
    });
    const { host, receive } = await start(bot, [message("earlier history")]);
    receive(message("first"));
    for (let index = 1; index <= 7; index++) {
      receive(message(`queued ${index}`));
    }
    expect(contexts[0]!.getPendingMessages().map((m) => m.content)).toEqual([
      "first",
    ]);
    release();
    await vi.waitFor(() => expect(contexts).toHaveLength(2));
    await idle(host);
    const session = contexts[1]!;
    const pending = session.getPendingMessages();
    expect(contexts[0]!.getPendingMessages().toString()).toBe(
      '[{"messageId":"first","from":"user","content":"first"}]',
    );
    expect(pending.map((m) => m.content)).toEqual([
      "queued 1",
      "queued 2",
      "queued 3",
      "queued 4",
      "queued 5",
      "queued 6",
      "queued 7",
    ]);
    expect(JSON.parse(pending.toString())).toEqual(
      pending.map(({ messageId, from, content }) => ({
        messageId,
        from,
        content,
      })),
    );
    expect(pending[0]!.chatId).toBe("chat");
    expect(JSON.parse(JSON.stringify(pending))).toEqual([...pending]);
    pending.pop();
    expect(session.getPendingMessages()).toHaveLength(7);
    expect(session).not.toHaveProperty("messages");
    expect(session).not.toHaveProperty("getMessagesString");
  });

  test("resolves state once before prompt and CLI, then refreshes it for the next session", async () => {
    const order: string[] = [];
    let language = "en";
    let promptState: unknown;
    const loader = vi.fn(async () => {
      order.push("language");
      return language;
    });
    const stateFactory = vi.fn(async () => ({
      language: loader,
      count: Promise.resolve(10),
      label: "chat",
      enabled: () => true,
    }));
    const bot = defineBot({
      id: "helper",
      name: "Display name",
      state: stateFactory,
      newSessionPrompt: (state) => {
        expectTypeOf(state.language).toEqualTypeOf<string>();
        expectTypeOf(state.count).toEqualTypeOf<number>();
        expectTypeOf(state.enabled).toEqualTypeOf<true>();
        order.push("prompt");
        promptState = state;
        return `${state.language} ${state.count} ${state.label} ${state.enabled}`;
      },
      newSession: (session, state) => {
        order.push("new");
        expect(state).toBe(promptState);
        expect(session.prompt).toContain(`${state.language} 10 chat true`);
        expect(session.prompt).not.toContain(session.runId);
        return `start ${state.language}`;
      },
    });
    const { host, receive } = await start(bot);
    receive(message("first"));
    await idle(host);
    language = "hr";
    receive(message("second"));
    await idle(host);
    expect(order).toEqual([
      "language",
      "prompt",
      "new",
      "language",
      "prompt",
      "new",
    ]);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(stateFactory).toHaveBeenCalledTimes(2);
    expect(processes.specs.map((spec) => spec.command)).toEqual([
      "start en",
      "start hr",
    ]);
  });

  test("queues arrivals during state resolution and bounds history to the session start", async () => {
    const now = Date.parse("2026-09-15T12:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    const history = [
      message("old", new Date(now - 600_001).toISOString()),
      message("boundary", new Date(now - 600_000).toISOString()),
    ];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prompts: string[] = [];
    const factory = vi.fn(async (session: BotSessionContext) => {
      await gate;
      return {
        recent: session.getMessages({ withinMs: 10 * 60_000 }),
        messages: session.getPendingMessages(),
      };
    });
    const bot = defineBot({
      id: "helper",
      name: "Display name",
      state: factory,
      newSessionPrompt: ({ recent, messages }) => {
        expect(JSON.parse(recent.toString())).toEqual(
          recent.map(({ messageId, from, content }) => ({
            messageId,
            from,
            content,
          })),
        );
        const prompt = `${recent.map((m) => m.content)}|${messages.map((m) => m.content)}`;
        prompts.push(prompt);
        return prompt;
      },
      newSession: "true",
    });
    const { host } = await start(bot, history);
    const first = message("first", new Date(now).toISOString());
    history.push(first);
    host.received(first);
    const second = message("second", new Date(now).toISOString());
    history.push(second);
    host.received(second);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(processes.specs).toHaveLength(0);
    vi.mocked(Date.now).mockReturnValue(now + 1_000);
    release();
    await vi.waitFor(() => expect(processes.specs).toHaveLength(2));
    await idle(host);
    expect(prompts).toEqual(["boundary,first|first", "first,second|second"]);
  });

  test.each(["state", "newSessionPrompt", "newSession"] as const)(
    "records a %s failure without spawning and starts the queued session",
    async (stage) => {
      let attempts = 0;
      const fail = () => {
        throw new Error("preparation failed");
      };
      const bot = defineBot({
        id: "helper",
        name: "Display name",
        state: () => {
          attempts += 1;
          return {
            value:
              stage === "state" && attempts === 1
                ? async () => fail()
                : "ready",
          };
        },
        newSessionPrompt: () =>
          stage === "newSessionPrompt" && attempts === 1 ? fail() : "ready",
        newSession: () =>
          stage === "newSession" && attempts === 1 ? fail() : "true",
      });
      const { host, sessionLog } = await start(bot);
      host.received(message("first"));
      host.received(message("second"));
      await vi.waitFor(() =>
        expect(sessionLog.succeeded).toHaveBeenCalledTimes(1),
      );
      await idle(host);
      expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
        exitCode: 1,
        reason: "The session could not be prepared: preparation failed",
      });
      expect(sessionLog.started).toHaveBeenCalledTimes(2);
      expect(processes.specs).toHaveLength(1);
    },
  );
});

describe("a session per message batch", () => {
  test("messages seconds apart each start a run with the newSession command", async () => {
    const base = Date.parse("2026-09-15T12:00:00Z");
    const bot = defineBot({
      id: "helper",
      name: "Display name",
      newSessionPrompt: "Start a new conversation.",
      newSession: ({ runId, prompt }) => {
        expect(prompt).toContain("Start a new conversation.");
        return `new ${runId}`;
      },
    });
    const { host, receive, sessionLog } = await start(bot);
    receive(message("first", new Date(base).toISOString()));
    await idle(host);
    receive(message("second", new Date(base + 3_000).toISOString()));
    await idle(host);
    const runs = sessionLog.started.mock.calls.map(([run]) => run);
    expect(runs).toHaveLength(2);
    expect(runs[0]!.runId).not.toBe(runs[1]!.runId);
    expect(runs.map((run) => run.tags.command)).toEqual(
      runs.map((run) => `new ${run.runId}`),
    );
    expect(processes.specs.map((spec) => spec.command)).toEqual(
      runs.map((run) => `new ${run.runId}`),
    );
  });
});

describe("thread sessions", () => {
  const reply = (content: string, threadId: string): ChatMessage => ({
    ...message(content),
    threadId,
  });

  test("each thread runs its own session beside the chat's and stops alone", async () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    const { host, receive, sessionLog } = await start(bot, [
      message("a"),
      message("b"),
    ]);
    processes.script = () => undefined;
    receive(message("top"));
    receive(reply("in a", "a"));
    receive(reply("in b", "b"));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(3));
    const running = [
      host.status("chat"),
      host.status("chat", "a"),
      host.status("chat", "b"),
    ].map((status) => status.running);
    expect(new Set(running).size).toBe(3);
    expect(running.every((runId) => runId !== undefined)).toBe(true);
    expect(
      sessionLog.started.mock.calls.map(([run]) => run.tags.threadId),
    ).toEqual([undefined, "a", "b"]);

    expect(host.stopSession("chat", "a")).toBe(true);
    await vi.waitFor(() =>
      expect(host.status("chat", "a").running).toBeUndefined(),
    );
    expect(host.status("chat").running).toBe(running[0]);
    expect(host.status("chat", "b").running).toBe(running[2]);
  });

  test("a thread's later session resumes the run of its first bot reply", async () => {
    const sessions: BotSession[] = [];
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSessionPrompt: "Be brief.",
      newSession: (session) => {
        sessions.push(session);
        return "true";
      },
    });
    const history: ChatMessage[] = [
      { ...message("root"), from: "bot", runId: "top-level-run" },
    ];
    const { host, receive } = await start(bot, history);
    receive(reply("first", "root"));
    await idle(host);
    const firstRun = sessions[0]!.runId;
    history.push(
      { ...reply("answer", "root"), from: "bot", runId: firstRun },
      { ...reply("later answer", "root"), from: "bot", runId: "later-run" },
    );
    receive(reply("second", "root"));
    await idle(host);

    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.thread).toEqual({
      root: expect.objectContaining({ messageId: "root" }),
    });
    expect(sessions[1]!.thread).toEqual({
      root: expect.objectContaining({ messageId: "root" }),
    });
    expect(sessions[0]!.resume).toBeUndefined();
    expect(sessions[1]!.resume).toBe(firstRun);
    expect(sessions[0]!.prompt).toContain("Be brief.");
    expect(sessions[0]!.prompt).toContain('You are the bot "helper"');
    expect(sessions[0]!.prompt).toContain('thread: "root"');
    expect(sessions[1]!.prompt).toBe("second");
  });

  test("a new thread's first session carries the instructions while another thread resumes", async () => {
    const sessions: BotSession[] = [];
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSessionPrompt: "Be brief.",
      newSession: (session) => {
        sessions.push(session);
        return "true";
      },
    });
    const history: ChatMessage[] = [message("a"), message("b")];
    const { host, receive } = await start(bot, history);
    receive(reply("first in a", "a"));
    await idle(host);
    history.push({
      ...reply("answer", "a"),
      from: "bot",
      runId: sessions[0]!.runId,
    });
    receive(reply("second in a", "a"));
    await idle(host);
    receive(reply("first in b", "b"));
    await idle(host);

    expect(sessions.map((session) => session.resume)).toEqual([
      undefined,
      sessions[0]!.runId,
      undefined,
    ]);
    expect(sessions[1]!.prompt).toBe("second in a");
    expect(sessions[2]!.prompt).toContain("Be brief.");
    expect(sessions[2]!.prompt).toContain('You are the bot "helper"');
    expect(sessions[2]!.prompt).toContain('thread: "b"');
  });

  test("a thread session in another directory starts a new conversation that later sessions in it resume", async () => {
    const sessions: BotSession[] = [];
    let cwd: string | undefined;
    const bot = defineBot({
      id: "helper",
      name: "helper",
      cwd: () => cwd,
      newSession: (session) => {
        sessions.push(session);
        return "true";
      },
    });
    const history: ChatMessage[] = [{ ...message("root"), from: "bot" }];
    const runs: RunState[] = [];
    const { host, receive, sessionLog } = await start(bot, history, runs);
    const answered = async (content: string) => {
      receive(reply(content, "root"));
      await idle(host);
      const session = sessions.at(-1)!;
      history.push({
        ...reply(`${content} answer`, "root"),
        from: "bot",
        runId: session.runId,
      });
      runs.push({
        runId: session.runId,
        runType: BOT_SESSION_RUN_TYPE,
        status: "succeeded",
        tags: sessionLog.started.mock.calls.at(-1)![0].tags,
        correlationId: "chat",
        startedAt: new Date(),
        startedPosition: 0,
      });
      return session;
    };

    const before = await answered("before");
    cwd = "worktree";
    const moved = await answered("moved");
    const after = await answered("after");

    expect(
      [before, moved, after].map(({ cwd, resume }) => ({ cwd, resume })),
    ).toEqual([
      { cwd: undefined, resume: undefined },
      { cwd: "worktree", resume: undefined },
      { cwd: "worktree", resume: moved.runId },
    ]);
    expect(sessionLog.started.mock.calls.map(([run]) => run.tags.cwd)).toEqual([
      undefined,
      "worktree",
      "worktree",
    ]);
    expect(processes.processes.map(({ spec }) => spec.cwd)).toEqual([
      undefined,
      "worktree",
      "worktree",
    ]);
  });

  async function rootChat(continuesRootChat: boolean) {
    const sessions: BotSession[] = [];
    const bot = defineBot({
      id: "helper",
      name: "helper",
      continuesRootChat,
      newSessionPrompt: "Be brief.",
      newSession: (session) => {
        sessions.push(session);
        return "true";
      },
    });
    const history: ChatMessage[] = [];
    const { host, receive, reset } = await start(bot, history);
    const answered = async (content: string) => {
      receive(message(content));
      await idle(host);
      const session = sessions.at(-1)!;
      history.push({
        ...message(`${content} answer`),
        from: "bot",
        runId: session.runId,
      });
      return session;
    };
    return { answered, reset };
  }

  test("a bot that continues the root chat resumes its first reply since the last reset", async () => {
    const { answered, reset } = await rootChat(true);

    const first = await answered("first");
    const second = await answered("second");
    reset();
    const third = await answered("third");
    const fourth = await answered("fourth");

    expect(first.resume).toBeUndefined();
    expect(second.resume).toBe(first.runId);
    expect(third.resume).toBeUndefined();
    expect(fourth.resume).toBe(third.runId);
    expect(first.prompt).toContain("Be brief.");
    expect(first.prompt).toContain('You are the bot "helper"');
    expect(second.prompt).toBe("second");
    expect(third.prompt).toContain("Be brief.");
    expect(third.prompt).toContain('You are the bot "helper"');
    expect(fourth.prompt).toBe("fourth");
  });

  test("a bot that does not continue the root chat starts each top-level session anew", async () => {
    const { answered } = await rootChat(false);

    const first = await answered("first");
    const second = await answered("second");

    expect(first.resume).toBeUndefined();
    expect(second.resume).toBeUndefined();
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
    tags: { bot: "helper", chatId: "chat", ...tags },
    correlationId: "chat",
    startedAt: new Date(),
    startedPosition: 0,
  });

  test("records the command at start and spawns it once the run is finished", async () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: ({ runId }) => `new ${runId}`,
      reopenTerminal: ({ runId }, state) =>
        `attach ${runId} ${JSON.stringify(state)}`,
    });
    const runs: RunState[] = [];
    const { host, receive, sessionLog } = await start(bot, [], runs);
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
      vars: { STELIS_RUN_ID: "", STELIS_CHAT_ID: "" },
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
    const { host } = await start(bot, [], runs);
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
    const { host, receive } = await start(bot);
    processes.script = () => undefined;
    receive(message("first"));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(1));
    const runId = host.status("chat").running!;
    const changed = vi.fn();
    host.onChange(changed);

    expect(host.activity("chat", "other", "Bash: ls")).toBe(false);
    expect(host.status("chat")).not.toHaveProperty("activity");
    expect(changed).not.toHaveBeenCalled();

    expect(host.activity("chat", runId, "Bash: ls")).toBe(true);
    expect(host.status("chat").activity).toBe("Bash: ls");
    expect(changed).toHaveBeenCalledOnce();
    expect(host.activity("chat", runId, undefined)).toBe(true);
    expect(host.status("chat")).not.toHaveProperty("activity");

    host.activity("chat", runId, "Read: notes.md");
    processes.processes.at(-1)!.exit(0);
    await idle(host);
    expect(host.status("chat")).not.toHaveProperty("activity");
    expect(host.activity("chat", runId, "late")).toBe(false);
  });
});
