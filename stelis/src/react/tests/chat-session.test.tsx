// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click as clickElement,
  mount,
  press,
  type Mounted,
} from "../../../test/helpers/react.js";
import {
  BOT_SESSION_RUN_TYPE,
  Chat,
  StelisProvider,
  type ChatEntry,
} from "../index.js";
import {
  done,
  json,
  payloads,
  rejected,
  systemRequest,
} from "./system-fetch.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({
    runId,
    running,
  }: {
    runId: string;
    running: boolean;
  }) => <div data-terminal={runId} data-running={running} />,
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.useFakeTimers();
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Run {
  runId: string;
  status: "running" | "exited";
  reopenable?: boolean;
}

let terminals: Run[] = [];

function server(runs: Run[], chat: { running?: string } = {}) {
  terminals = runs;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    if (request?.type === "stelis.ReopenRun") {
      const run = runs.find((entry) => entry.runId === request.payload.runId);
      if (run === undefined) {
        return rejected("No run with this run id.");
      }
      run.status = "running";
      return done();
    }
    if (request?.type === "stelis.ReadChannel") {
      return json({ channel: { queuedMessageIds: [], ...chat }, messages: [] });
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const publish = (runs = terminals) =>
  act(async () => MockWebSocket.watching.terminals(runs));
const poll = (ms = 1_000) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const ANIMATION_FRAME_MS = 20;
async function click(target: Element | null) {
  await clickElement(target);
  await poll(ANIMATION_FRAME_MS);
}
const modal = () =>
  chatRoot().querySelector<HTMLDivElement>(".stelis-chat-terminal-modal");
const terminal = (attribute: "data-terminal" | "data-running") =>
  modal()?.querySelector("[data-terminal]")?.getAttribute(attribute);
const menuItems = () =>
  [...chatRoot().querySelectorAll<HTMLElement>('[role="menuitem"]')].map(
    (item) => [item.textContent, item.hasAttribute("data-disabled")],
  );
const botMessages = () => [
  ...chatRoot().querySelectorAll(".stelis-chat-message.bot"),
];

async function render(props: {
  entries?: ChatEntry[];
  thinking?: boolean;
  runId?: string;
}) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        bot="notes"
        channelId="chat"
        entries={props.entries ?? []}
        catchingUp={false}
        thinking={props.thinking}
        terminalRunId={props.runId}
        open
      />
    </StelisProvider>,
  );
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
}

test("puts the running session beside the status line and opens its terminal", async () => {
  const runs: Run[] = [];
  server(runs);
  await render({ thinking: true, runId: "run" });
  expect(chatRoot().querySelector(".stelis-chat-workspace > aside")).toBeNull();
  const watch = () =>
    chatRoot().querySelector<HTMLButtonElement>(
      ".stelis-chat-typing + .stelis-chat-session-button",
    );
  expect(watch()?.getAttribute("aria-label")).toBe("Watch session");
  expect(watch()?.disabled).toBe(true);
  runs.push({ runId: "run", status: "running" });
  await publish();
  expect(watch()?.disabled).toBe(false);
  await click(watch());
  expect(modal()?.hasAttribute("data-open")).toBe(true);
  expect(modal()?.querySelector("header")?.textContent).toContain(
    "Bot session · running",
  );
  expect(terminal("data-terminal")).toBe("run");
  expect(terminal("data-running")).toBe("true");
  runs[0]!.status = "exited";
  await publish();
  expect(terminal("data-running")).toBe("false");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  expect(modal()).toBeNull();
  await poll(1);
  expect(chatRoot().activeElement).toBe(
    chatRoot().querySelector(".stelis-chat-compose textarea"),
  );
  expect(
    chatRoot().querySelector(".stelis-chat-panel")?.hasAttribute("data-open"),
  ).toBe(true);
});

test("finds the running session from the chat's status when the app names none", async () => {
  server([{ runId: "from-status", status: "running" }], {
    running: "from-status",
  });
  await render({ thinking: true });
  await publish();
  await click(chatRoot().querySelector(".stelis-chat-session-button"));
  expect(terminal("data-terminal")).toBe("from-status");
});

test("a live session's reply can be attached to, not reopened", async () => {
  server([{ runId: "live", status: "running" }]);
  await render({
    entries: [{ id: "reply", from: "bot", text: "On it", runId: "live" }],
  });
  await publish();
  const [message] = botMessages();
  const options = message!.querySelector('[aria-label="Session options"]')!;
  expect(options.getAttribute("aria-haspopup")).toBe("menu");
  await click(options);
  expect(options.getAttribute("aria-expanded")).toBe("true");
  expect(menuItems()).toEqual([["Attach to session", false]]);
  await click(chatRoot().querySelector('[role="menuitem"]'));
  expect(chatRoot().querySelector('[role="menu"]')).toBeNull();
  expect(terminal("data-terminal")).toBe("live");
  expect(terminal("data-running")).toBe("true");
});

test("a finished session's reply reopens its terminal when the run declared how", async () => {
  const fetch = server([{ runId: "done", status: "exited" }]);
  await render({
    entries: [
      { id: "question", from: "user", text: "Summarize" },
      { id: "reply", from: "bot", text: "Done", runId: "done" },
      { id: "old", from: "bot", text: "Earlier", runId: "pruned" },
    ],
  });
  await act(async () => {
    MockWebSocket.last.deliver(
      {
        ...envelope(1, "stelis.RunStarted", {
          runId: "done",
          runType: BOT_SESSION_RUN_TYPE,
          tags: {
            channelId: "chat",
            command: "claude",
            reopenTerminal: "claude --resume done",
          },
        }),
        correlationId: "chat",
      },
      {
        ...envelope(2, "stelis.RunStarted", {
          runId: "pruned",
          runType: BOT_SESSION_RUN_TYPE,
          tags: { channelId: "chat", command: "claude" },
        }),
        correlationId: "chat",
      },
    );
    MockWebSocket.last.caughtUp();
  });
  await publish();
  const [done, pruned] = botMessages();
  await click(pruned!.querySelector('[aria-label="Session options"]'));
  expect(menuItems()).toEqual([["Attach to session", true]]);
  await press(document, "Escape");
  await poll(1);
  await click(done!.querySelector('[aria-label="Session options"]'));
  expect(menuItems()).toEqual([
    ["Attach to session", true],
    ["Reopen session", false],
  ]);
  await click(chatRoot().querySelectorAll('[role="menuitem"]')[1]!);
  await poll(20);
  expect(payloads(fetch, "stelis.ReopenRun")).toEqual([{ runId: "done" }]);
  expect(terminal("data-terminal")).toBe("done");
  expect(modal()?.querySelector("pre")?.textContent).toBe("claude");
  await publish();
  expect(terminal("data-running")).toBe("true");
});

test("a refused reopen is reported in the chat", async () => {
  const fetch = server([{ runId: "gone", status: "exited", reopenable: true }]);
  await render({
    entries: [{ id: "reply", from: "bot", text: "Done", runId: "gone" }],
  });
  await publish();
  const [message] = botMessages();
  await click(message!.querySelector('[aria-label="Session options"]'));
  fetch.mockResolvedValueOnce(rejected("No run with this run id."));
  await click(chatRoot().querySelectorAll('[role="menuitem"]')[1]!);
  await poll(20);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "No run with this run id.",
  );
  expect(modal()).toBeNull();
});

test("Escape closes the session menu without closing the chat", async () => {
  server([{ runId: "live", status: "running" }]);
  await render({
    entries: [{ id: "reply", from: "bot", text: "On it", runId: "live" }],
  });
  const [message] = botMessages();
  const options = message!.querySelector<HTMLElement>(
    '[aria-label="Session options"]',
  )!;
  await click(options);
  await press(chatRoot().activeElement!, "Escape");
  expect(chatRoot().querySelector('[role="menu"]')).toBeNull();
  await poll(1);
  expect(chatRoot().activeElement).toBe(options);
  expect(
    chatRoot().querySelector(".stelis-chat-panel")?.hasAttribute("data-open"),
  ).toBe(true);
});

test("does not watch terminals for a chat with no sessions", async () => {
  server([]);
  await render({ entries: [{ id: "greeting", from: "bot", text: "Hi" }] });
  await poll();
  expect(
    MockWebSocket.instances.some((socket) => socket.watchesTerminals),
  ).toBe(false);
  expect(chatRoot().querySelector('[aria-label="Session options"]')).toBeNull();
});

test("dynamic bots tag each reply with the session that sent it", async () => {
  const bot = {
    id: "chef",
    name: "Chef",
    template: "claude",
    config: {},
    version: 1,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.includes("/api/queries/stelis.ListBots?")
          ? { bots: [bot] }
          : url.includes("/api/queries/stelis.ListDynamicBotTemplates?")
            ? { templates: [] }
            : { queuedMessageIds: [] },
      ),
    ),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", bot),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "book",
        name: bot.id,
        bots: [{ bot: bot.id, notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelMessageReceived", {
        channelId: "book",
        messageId: "q",
        content: "Hi",
        mentions: [],
      }),
      {
        ...envelope(4, "stelis.ChannelMessageSent", {
          channelId: "book",
          authorId: bot.id,
          messageId: "a",
          content: "Yo",
          mentions: [],
        }),
        runId: "session",
      },
    );
    MockWebSocket.last.caughtUp();
  });
  await poll(20);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await publish([{ runId: "session", status: "running" }]);
  const [message] = botMessages();
  expect(message?.querySelector(".stelis-chat-text")?.textContent).toBe("Yo");
  await click(message!.querySelector('[aria-label="Session options"]'));
  await click(chatRoot().querySelector('[role="menuitem"]'));
  expect(terminal("data-terminal")).toBe("session");
});

test("dynamic chat shows the conversation of a configured bot", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.includes("/api/queries/stelis.ListBots?")
          ? { bots: [{ id: "keeper", name: "Keeper" }] }
          : url.includes("/api/queries/stelis.ListDynamicBotTemplates?")
            ? { templates: [] }
            : { queuedMessageIds: [] },
      ),
    ),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.ChannelOpened", {
        channelId: "book",
        name: "keeper",
        bots: [{ bot: "keeper", notify: "all" }],
        direct: true,
      }),
      envelope(2, "stelis.ChannelMessageReceived", {
        channelId: "book",
        messageId: "q",
        content: "Hi",
        mentions: [],
      }),
      envelope(3, "stelis.ChannelMessageSent", {
        channelId: "book",
        authorId: "keeper",
        messageId: "a",
        content: "Yo",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await poll(20);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(
    [
      ...chatRoot().querySelectorAll(".stelis-chat-bubble, .stelis-chat-text"),
    ].map((message) => message.textContent),
  ).toEqual(["Hi", "Yo"]);
});

test("a persisted completion offers reopening the completed Run", async () => {
  const fetch = server([{ runId: "done", status: "exited", reopenable: true }]);
  await render({
    entries: [
      {
        id: "notice",
        from: "bot",
        text: "Session finished",
        runId: "done",
        notice: "session-finished",
      },
    ],
  });
  await publish();
  expect(chatRoot().querySelector(".stelis-chat-completion")?.textContent).toBe(
    "Session finished",
  );
  await click(
    botMessages()[0]!.querySelector('[aria-label="Session options"]'),
  );
  expect(menuItems()).toContainEqual(["Reopen session", false]);
  await click(
    [...chatRoot().querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Reopen session",
    )!,
  );
  expect(payloads(fetch, "stelis.ReopenRun")).toEqual([{ runId: "done" }]);
});
