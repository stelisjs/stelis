import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { BotSessionHost, type BotSessionLog } from "../bot-session-host.js";
import { defineBot, type BotDef, type BotSessionContext, type ChatMessage } from "../bot.js";
import { PtyTerminal } from "../../runs/pty-terminal.js";
import type { TaskState } from "../../tasks/task-fold.js";
import { BOT_SESSION_TASK_TYPE } from "../../stelisTasks.js";

vi.mock("../../runs/pty-terminal.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../runs/pty-terminal.js")>()),
  loadNodePty: vi.fn(async () => ({})),
}));

const hosts: BotSessionHost[] = [];
beforeEach(() => {
  vi.spyOn(PtyTerminal.prototype, "spawn").mockResolvedValue(0);
});
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
  vi.restoreAllMocks();
});

const message = (content: string, at = new Date().toISOString()): ChatMessage => ({
  chatId: "chat",
  messageId: content,
  from: "user",
  content,
  at,
});

async function start(bot: BotDef, history: ChatMessage[] = [], tasks: TaskState[] = []) {
  const sessionLog = {
    dispatched: vi.fn<BotSessionLog["dispatched"]>(async () => {}),
    claimed: vi.fn(async () => {}),
    succeeded: vi.fn(async () => {}),
    failed: vi.fn(async () => {}),
  };
  const host = new BotSessionHost({
    projectRoot: process.cwd(),
    bots: [bot],
    chats: { get: () => ({ bot: bot.name, messages: history }), eventIdOf: (id) => id },
    taskBoard: { all: () => tasks },
    sessionLog,
  });
  hosts.push(host);
  await host.start("http://localhost:1234");
  const receive = (message: ChatMessage) => {
    history.push(message);
    host.received(message);
  };
  return { host, sessionLog, receive };
}

async function idle(host: BotSessionHost) {
  await vi.waitFor(() =>
    expect(host.snapshot().every((run) => run.status === "exited")).toBe(true),
  );
}

describe("bot session preparation", () => {
  test("resolves state once before prompt and CLI, then refreshes it when reopening", async () => {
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
      name: "helper",
      state: stateFactory,
      prompt: (state) => {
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
        expect(session.prompt).toContain("en 10 chat true");
        expect(session.prompt).not.toContain(session.taskId);
        expect(session.sessions).toEqual([]);
        return "first";
      },
      reopenSession: {
        withinMs: 5 * 60_000,
        command: (session, state) => {
          order.push("reopen");
          expect(state).toBe(promptState);
          expect(state.language).toBe("hr");
          expect(session.prompt).toContain("hr 10 chat true");
          expect(session.sessions).toHaveLength(1);
          return "resumed";
        },
      },
    });
    const { host, receive } = await start(bot);
    receive(message("first"));
    await idle(host);
    language = "hr";
    receive(message("second"));
    await idle(host);
    expect(order).toEqual(["language", "prompt", "new", "language", "prompt", "reopen"]);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(stateFactory).toHaveBeenCalledTimes(2);
    expect(PtyTerminal.prototype.spawn).toHaveBeenNthCalledWith(
      2,
      {},
      expect.objectContaining({ command: "resumed" }),
    );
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
      // Time elapsed and another message arrived while the loader was waiting.
      return { recent: session.getMessages({ withinMs: 10 * 60_000 }), messages: session.messages };
    });
    const bot = defineBot({
      name: "helper",
      state: factory,
      prompt: ({ recent, messages }) => {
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
    expect(PtyTerminal.prototype.spawn).not.toHaveBeenCalled();
    vi.mocked(Date.now).mockReturnValue(now + 1_000);
    release();
    await vi.waitFor(() => expect(PtyTerminal.prototype.spawn).toHaveBeenCalledTimes(2));
    await idle(host);
    expect(prompts).toEqual(["boundary|first", "first|second"]);
  });

  test.each(["state", "prompt", "newSession"] as const)(
    "records a %s failure without spawning and starts the queued session",
    async (stage) => {
      let attempts = 0;
      const fail = () => {
        throw new Error("preparation failed");
      };
      const bot = defineBot({
        name: "helper",
        state: () => {
          attempts += 1;
          return { value: stage === "state" && attempts === 1 ? async () => fail() : "ready" };
        },
        prompt: () => (stage === "prompt" && attempts === 1 ? fail() : "ready"),
        newSession: () => (stage === "newSession" && attempts === 1 ? fail() : "true"),
      });
      const { host, sessionLog } = await start(bot);
      host.received(message("first"));
      host.received(message("second"));
      await vi.waitFor(() => expect(sessionLog.succeeded).toHaveBeenCalledTimes(1));
      await idle(host);
      expect(sessionLog.failed).toHaveBeenCalledWith(expect.any(String), {
        exitCode: 1,
        reason: "The session could not be prepared: preparation failed",
      });
      expect(sessionLog.dispatched).toHaveBeenCalledTimes(2);
      expect(PtyTerminal.prototype.spawn).toHaveBeenCalledTimes(1);
    },
  );
});

describe("bot session reopen window", () => {
  const base = Date.parse("2026-09-15T12:00:00Z");
  const at = (id: string, offset: number) => message(id, new Date(base + offset).toISOString());
  const bot = defineBot({
    name: "helper",
    state: ({ sessions }) => ({ reopening: sessions.length > 0 }),
    newSession: ({ taskId }, { reopening }) => {
      expect(reopening).toBe(false);
      return `new ${taskId}`;
    },
    reopenSession: {
      withinMs: 5 * 60_000,
      command: ({ sessions }, { reopening }) => {
        expect(reopening).toBe(true);
        return `resume ${sessions[0]}`;
      },
    },
  });

  test.each([
    [299_999, true],
    [300_000, false],
    [300_001, false],
  ])("a gap of %i ms reopens: %s", async (gap, reopen) => {
    const { host, receive, sessionLog } = await start(bot);
    receive(at("first", 0));
    await idle(host);
    receive(at("second", gap));
    await idle(host);
    const [first, second] = sessionLog.dispatched.mock.calls.map(([run]) => run);
    expect(second!.input.reopen).toBe(reopen ? true : undefined);
    expect(second!.input.command).toBe(
      reopen ? `resume ${first!.taskId}` : `new ${second!.taskId}`,
    );
  });

  test("starts a new conversation after expiry and resumes that conversation next", async () => {
    const { host, receive, sessionLog } = await start(bot);
    for (const [id, offset] of [
      ["first", 0],
      ["expired", 300_000],
      ["follow-up", 300_001],
    ] as const) {
      receive(at(id, offset));
      await idle(host);
    }
    const runs = sessionLog.dispatched.mock.calls.map(([run]) => run);
    expect(runs.map((run) => run.input.reopen)).toEqual([undefined, undefined, true]);
    expect(runs[2]!.input.command).toBe(`resume ${runs[1]!.taskId}`);
  });

  test("measures from the preceding bot reply, not the previous session start", async () => {
    const history: ChatMessage[] = [];
    const { host, receive, sessionLog } = await start(bot, history);
    receive(at("first", 0));
    await idle(host);
    history.push({ ...at("reply", 300_000), from: "bot" });
    receive(at("follow-up", 300_001));
    await idle(host);
    expect(sessionLog.dispatched.mock.calls[1]![0].input.reopen).toBe(true);
  });

  test("uses the first queued arrival even when the process finishes after the window", async () => {
    let finish!: (code: number) => void;
    vi.mocked(PtyTerminal.prototype.spawn).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { host, receive, sessionLog } = await start(bot);
    receive(at("first", 0));
    await vi.waitFor(() => expect(finish).toBeDefined());
    receive(at("queued", 1));
    receive(at("later-queued", 600_000));
    vi.spyOn(Date, "now").mockReturnValue(base + 900_000);
    finish(0);
    await vi.waitFor(() => expect(sessionLog.succeeded).toHaveBeenCalledTimes(2));
    expect(sessionLog.dispatched.mock.calls[1]![0].input.reopen).toBe(true);
  });

  test.each([undefined, { withinMs: 0, command: "resume" }])(
    "always starts fresh when reopening is disabled: %j",
    async (reopenSession) => {
      const { host, receive, sessionLog } = await start(
        defineBot({ name: "helper", newSession: "new", reopenSession }),
      );
      receive(at("first", 0));
      await idle(host);
      receive(at("second", 0));
      await idle(host);
      expect(sessionLog.dispatched.mock.calls.map(([run]) => run.input.command)).toEqual([
        "new",
        "new",
      ]);
    },
  );

  test("a failed fresh launch cannot fall back to an expired conversation", async () => {
    vi.mocked(PtyTerminal.prototype.spawn).mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const { host, receive, sessionLog } = await start(bot);
    for (const [id, offset] of [
      ["first", 0],
      ["expired", 300_000],
      ["retry", 300_001],
    ] as const) {
      receive(at(id, offset));
      await idle(host);
    }
    expect(sessionLog.dispatched.mock.calls.map(([run]) => run.input.reopen)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test.each(["succeeded", "failed"] as const)(
    "restores the latest conversation after restart when its launch %s",
    async (status) => {
      const tasks: TaskState[] = [
        { taskId: "old", input: { chatId: "chat" }, status: "succeeded" },
        { taskId: "old-reopen", input: { chatId: "chat", reopen: true }, status: "succeeded" },
        { taskId: "new", input: { chatId: "chat" }, status },
      ].map((task, index) => ({
        ...task,
        status: task.status as TaskState["status"],
        taskType: BOT_SESSION_TASK_TYPE,
        correlationId: "chat",
        dispatchedAt: new Date(base),
        dispatchPosition: index,
      }));
      const { host, receive, sessionLog } = await start(bot, [at("previous", 0)], tasks);
      receive(at("next", 1));
      await idle(host);
      const run = sessionLog.dispatched.mock.calls[0]![0];
      expect(run.input.command).toBe(status === "succeeded" ? "resume new" : `new ${run.taskId}`);
    },
  );
});
