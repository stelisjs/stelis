import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { BotSessionHost } from "../bot-session-host.js";
import { defineBot, type BotDef, type BotSessionContext, type ChatMessage } from "../bot.js";
import { PtyTerminal } from "../../runs/pty-terminal.js";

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

async function start(bot: BotDef, history: ChatMessage[] = []) {
  const sessionLog = {
    dispatched: vi.fn(async () => {}),
    claimed: vi.fn(async () => {}),
    succeeded: vi.fn(async () => {}),
    failed: vi.fn(async () => {}),
  };
  const host = new BotSessionHost({
    projectRoot: process.cwd(),
    bots: [bot],
    chats: { get: () => ({ bot: bot.name, messages: history }), eventIdOf: (id) => id },
    taskBoard: { all: () => [] },
    sessionLog,
  });
  hosts.push(host);
  await host.start("http://localhost:1234");
  return { host, sessionLog };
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
      newSessionCli: (session, state) => {
        order.push("new");
        expect(state).toBe(promptState);
        expect(session.prompt).toContain("en 10 chat true");
        expect(session.prompt).toContain(`This session is run ${session.taskId}`);
        expect(session.sessions).toEqual([]);
        return "first";
      },
      reopenSessionCli: (session, state) => {
        order.push("reopen");
        expect(state).toBe(promptState);
        expect(state.language).toBe("hr");
        expect(session.prompt).toContain("hr 10 chat true");
        expect(session.sessions).toHaveLength(1);
        return "resumed";
      },
    });
    const { host } = await start(bot);
    host.received(message("first"));
    await idle(host);
    language = "hr";
    host.received(message("second"));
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
      newSessionCli: "true",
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

  test.each(["state", "prompt", "newSessionCli"] as const)(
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
        newSessionCli: () => (stage === "newSessionCli" && attempts === 1 ? fail() : "true"),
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
