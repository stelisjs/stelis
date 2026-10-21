import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { AttachmentUrls } from "../attachment-urls.js";
import { BotSessionHost, type BotSessionLog } from "../bot-session-host.js";
import { defineBot, type BotDef, type BotSessionContext, type ChatMessage } from "../bot.js";
import type { RunState } from "../../runs/run-fold.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/stelis-runs.js";
import { FakeProcessHost, type FakeProcessScript } from "../../../testing/fake-process-host.js";

const hosts: BotSessionHost[] = [];
let processes: FakeProcessHost;
beforeEach(() => {
  processes = new FakeProcessHost();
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

async function start(bot: BotDef, history: ChatMessage[] = [], runs: RunState[] = []) {
  const sessionLog = {
    started: vi.fn<BotSessionLog["started"]>(async () => {}),
    succeeded: vi.fn(async () => {}),
    failed: vi.fn(async () => {}),
  };
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: [bot],
    chats: { get: () => ({ bot: bot.id, messages: history }), eventIdOf: (id) => id },
    runBoard: { get: (id) => runs.find((run) => run.runId === id), all: () => runs },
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
        expect(session.prompt).not.toContain(session.runId);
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
    expect(processes.specs[1]).toMatchObject({ command: "resumed" });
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
      expect(sessionLog.started).toHaveBeenCalledTimes(2);
      expect(processes.specs).toHaveLength(1);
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
    newSession: ({ runId, prompt }) => {
      expect(prompt).toContain("Start a new conversation.");
      expect(prompt).not.toContain("Continue the conversation.");
      return `new ${runId}`;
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
    const [first, second] = sessionLog.started.mock.calls.map(([run]) => run);
    expect(second!.input.reopen).toBe(reopen ? true : undefined);
    expect(second!.input.command).toBe(reopen ? `resume ${first!.runId}` : `new ${second!.runId}`);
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
    const runs = sessionLog.started.mock.calls.map(([run]) => run);
    expect(runs.map((run) => run.input.reopen)).toEqual([undefined, undefined, true]);
    expect(runs[2]!.input.command).toBe(`resume ${runs[1]!.runId}`);
  });

  test("measures from the preceding bot reply, not the previous session start", async () => {
    const history: ChatMessage[] = [];
    const { host, receive, sessionLog } = await start(bot, history);
    receive(at("first", 0));
    await idle(host);
    history.push({ ...at("reply", 300_000), from: "bot" });
    receive(at("follow-up", 300_001));
    await idle(host);
    expect(sessionLog.started.mock.calls[1]![0].input.reopen).toBe(true);
  });

  test("uses the first queued arrival even when the process finishes after the window", async () => {
    processes.script = vi.fn<FakeProcessScript>(() => 0).mockReturnValueOnce(undefined);
    const { receive, sessionLog } = await start(bot);
    receive(at("first", 0));
    await vi.waitFor(() => expect(processes.processes).toHaveLength(1));
    receive(at("queued", 1));
    receive(at("later-queued", 600_000));
    vi.spyOn(Date, "now").mockReturnValue(base + 900_000);
    processes.processes[0]!.exit(0);
    await vi.waitFor(() => expect(sessionLog.succeeded).toHaveBeenCalledTimes(2));
    expect(sessionLog.started.mock.calls[1]![0].input.reopen).toBe(true);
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
      expect(sessionLog.started.mock.calls.map(([run]) => run.input.command)).toEqual([
        "new",
        "new",
      ]);
    },
  );

  test("a failed fresh launch cannot fall back to an expired conversation", async () => {
    processes.script = vi
      .fn<FakeProcessScript>(() => 0)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(1);
    const { host, receive, sessionLog } = await start(bot);
    for (const [id, offset] of [
      ["first", 0],
      ["expired", 300_000],
      ["retry", 300_001],
    ] as const) {
      receive(at(id, offset));
      await idle(host);
    }
    expect(sessionLog.started.mock.calls.map(([run]) => run.input.reopen)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test.each(["succeeded", "failed"] as const)(
    "restores the latest conversation after restart when its launch %s",
    async (status) => {
      const runs: RunState[] = [
        { runId: "old", input: { chatId: "chat" }, status: "succeeded" },
        { runId: "old-reopen", input: { chatId: "chat", reopen: true }, status: "succeeded" },
        { runId: "new", input: { chatId: "chat" }, status },
      ].map((run, index) => ({
        ...run,
        status: run.status as RunState["status"],
        runType: BOT_SESSION_RUN_TYPE,
        correlationId: "chat",
        startedAt: new Date(base),
        startedPosition: index,
      }));
      const { host, receive, sessionLog } = await start(bot, [at("previous", 0)], runs);
      receive(at("next", 1));
      await idle(host);
      const run = sessionLog.started.mock.calls[0]![0];
      expect(run.input.command).toBe(status === "succeeded" ? "resume new" : `new ${run.runId}`);
    },
  );
});

describe("reopening a finished session's terminal", () => {
  const run = (runId: string, status: RunState["status"], input = {}): RunState => ({
    runId,
    runType: BOT_SESSION_RUN_TYPE,
    status,
    input: { bot: "helper", chatId: "chat", ...input },
    correlationId: "chat",
    startedAt: new Date(),
    startedPosition: 0,
  });

  test("records the command at start and spawns it once the run is finished", async () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      newSession: ({ runId }) => `new ${runId}`,
      reopenTerminal: ({ runId }, state) => `attach ${runId} ${JSON.stringify(state)}`,
    });
    const runs: RunState[] = [];
    const { host, receive, sessionLog } = await start(bot, [], runs);
    receive(message("first"));
    await idle(host);
    const { runId, input } = sessionLog.started.mock.calls[0]![0];
    expect(input.reopenTerminal).toBe(`attach ${runId} {}`);
    expect(host.snapshot()).toEqual([expect.objectContaining({ runId, reopenable: true })]);

    runs.push(run(runId, "running", input));
    expect(host.reopen(runId)).toBe("not-finished");
    runs[0] = run(runId, "succeeded", input);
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

  test("rebuilds a run this process no longer holds from its recorded input", async () => {
    const bot = defineBot({ id: "helper", name: "helper", newSession: "true" });
    const runs = [
      run("kept", "failed", { reopenTerminal: "attach kept", cwd: "sub" }),
      run("plain", "succeeded"),
    ];
    const { host } = await start(bot, [], runs);
    expect(host.reopen("missing")).toBe("unknown-run");
    expect(host.reopen("plain")).toBe("not-declared");
    expect(host.reopen("kept")).toBeUndefined();
    expect(processes.specs.at(-1)).toMatchObject({ command: "attach kept", cwd: "sub" });
    await idle(host);
    expect(host.snapshot()).toEqual([
      expect.objectContaining({ runId: "kept", status: "exited", reopenable: true }),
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
