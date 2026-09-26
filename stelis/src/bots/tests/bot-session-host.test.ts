import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { AttachmentStore } from "../attachment-store.js";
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
    attachments: new AttachmentStore(process.cwd()),
    projectRoot: process.cwd(),
    bots: [bot],
    chats: { get: () => ({ bot: bot.id, messages: history }), eventIdOf: (id) => id },
    taskBoard: { get: (id) => tasks.find((task) => task.taskId === id), all: () => tasks },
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
    for (let index = 1; index <= 7; index++) receive(message(`queued ${index}`));
    expect(contexts[0]!.getPendingMessages().map((m) => m.content)).toEqual(["first"]);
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
      pending.map(({ messageId, from, content }) => ({ messageId, from, content })),
    );
    expect(pending[0]!.chatId).toBe("chat");
    expect(JSON.parse(JSON.stringify(pending))).toEqual([...pending]);
    pending.pop();
    expect(session.getPendingMessages()).toHaveLength(7);
    expect(session).not.toHaveProperty("messages");
    expect(session).not.toHaveProperty("getMessagesString");
  });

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
      reopenedSessionPrompt: (state) => {
        expectTypeOf(state.language).toEqualTypeOf<string>();
        order.push("reopened prompt");
        promptState = state;
        return `Continue in ${state.language}`;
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
          expect(session.prompt).toContain("Continue in hr");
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
    expect(order).toEqual(["language", "prompt", "new", "language", "reopened prompt", "reopen"]);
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
          recent.map(({ messageId, from, content }) => ({ messageId, from, content })),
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
    expect(PtyTerminal.prototype.spawn).not.toHaveBeenCalled();
    vi.mocked(Date.now).mockReturnValue(now + 1_000);
    release();
    await vi.waitFor(() => expect(PtyTerminal.prototype.spawn).toHaveBeenCalledTimes(2));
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
          return { value: stage === "state" && attempts === 1 ? async () => fail() : "ready" };
        },
        newSessionPrompt: () => (stage === "newSessionPrompt" && attempts === 1 ? fail() : "ready"),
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
    id: "helper",
    name: "Display name",
    newSessionPrompt: "Start a new conversation.",
    reopenedSessionPrompt: "Continue the conversation.",
    newSession: ({ taskId, prompt }) => {
      expect(prompt).toContain("Start a new conversation.");
      expect(prompt).not.toContain("Continue the conversation.");
      return `new ${taskId}`;
    },
    reopenSession: {
      withinMs: 5 * 60_000,
      command: ({ sessions, prompt }) => {
        expect(prompt).toContain("Continue the conversation.");
        expect(prompt).not.toContain("Start a new conversation.");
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
        defineBot({ id: "helper", name: "Display name", newSession: "new", reopenSession }),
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

describe("reopening a finished session's terminal", () => {
  const task = (taskId: string, status: TaskState["status"], input = {}): TaskState => ({
    taskId,
    taskType: BOT_SESSION_TASK_TYPE,
    status,
    input: { bot: "helper", chatId: "chat", ...input },
    correlationId: "chat",
    dispatchedAt: new Date(),
    dispatchPosition: 0,
  });

  test("records the command at dispatch and spawns it once the run is finished", async () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: ({ taskId }) => `new ${taskId}`,
      reopenTerminal: ({ taskId }, state) => `attach ${taskId} ${JSON.stringify(state)}`,
    });
    const tasks: TaskState[] = [];
    const { host, receive, sessionLog } = await start(bot, [], tasks);
    receive(message("first"));
    await idle(host);
    const { taskId, input } = sessionLog.dispatched.mock.calls[0]![0];
    expect(input.reopenTerminal).toBe(`attach ${taskId} {}`);
    expect(host.snapshot()).toEqual([expect.objectContaining({ taskId, reopenable: true })]);

    tasks.push(task(taskId, "running", input));
    expect(host.reopen(taskId)).toBe("not-finished");
    tasks[0] = task(taskId, "succeeded", input);
    let exit!: (code: number) => void;
    vi.mocked(PtyTerminal.prototype.spawn).mockReturnValueOnce(
      new Promise((resolve) => (exit = resolve)),
    );
    expect(host.reopen(taskId)).toBeUndefined();
    expect(PtyTerminal.prototype.spawn).toHaveBeenLastCalledWith(
      {},
      expect.objectContaining({
        command: `attach ${taskId} {}`,
        env: expect.objectContaining({ STELIS_TASK_ID: "", STELIS_CHAT_ID: "" }),
      }),
    );
    expect(host.snapshot()[0]!.status).toBe("running");
    expect(host.session(taskId)).toBeUndefined();
    expect(host.status("chat").running).toBeUndefined();
    expect(host.reopen(taskId)).toBe("already-open");
    exit(0);
    await idle(host);
  });

  test("rebuilds a run this process no longer holds from its recorded input", async () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    const tasks = [
      task("kept", "failed", { reopenTerminal: "attach kept", cwd: "sub" }),
      task("plain", "succeeded"),
    ];
    const { host } = await start(bot, [], tasks);
    expect(host.reopen("missing")).toBe("unknown-task");
    expect(host.reopen("plain")).toBe("not-declared");
    expect(host.reopen("kept")).toBeUndefined();
    expect(PtyTerminal.prototype.spawn).toHaveBeenLastCalledWith(
      {},
      expect.objectContaining({ command: "attach kept", cwd: `${process.cwd()}/sub` }),
    );
    await idle(host);
    expect(host.snapshot()).toEqual([
      expect.objectContaining({ taskId: "kept", status: "exited", reopenable: true }),
    ]);
  });
});
