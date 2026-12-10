// @vitest-environment happy-dom

import { chatRoot, dispatchChat } from "./chat-test-root.js";
import { act, useState } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  press,
  settle,
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { SERVED_UI } from "../../shared/served-ui.js";
import { Chat, type ChatProps, StelisProvider } from "../index.js";
import { done, json, rejected, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ plugins: [] })),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

async function render(props: Partial<ChatProps> = {}) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" entries={[]} catchingUp={false} {...props} />
    </StelisProvider>,
  );
  return chatRoot();
}

const typeMessage = (container: ParentNode, value: string) =>
  type(container.querySelector("textarea"), value);

const chatCalls = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === "POST",
  );
const sent = (call: unknown[]) =>
  systemRequest(call[0], call[1] as RequestInit | undefined);
const status = (channel: Record<string, unknown>) =>
  json({ channel, messages: [] });
const isCommand = (type: string, url: unknown, init?: RequestInit) =>
  systemRequest(url, init)?.type === type;

test("shows a configured avatar in the bot list and conversation header", async () => {
  const container = await render({
    open: true,
    bot: "Guesteau",
    avatar: "/chef.svg",
  });
  const preview = container.querySelector(
    ".stelis-chat-bot-row .stelis-chat-avatar img",
  );
  expect(preview?.getAttribute("src")).toBe("/chef.svg");
  expect(preview?.getAttribute("alt")).toBe("");
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(
    container
      .querySelector(
        '.stelis-chat-bot-row[aria-current="true"] .stelis-chat-avatar img',
      )
      ?.getAttribute("src"),
  ).toBe("/chef.svg");
  expect(
    container.querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Guesteau");
});

test("opens the modal, remembers read replies, and opens a session terminal", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => status({})),
  );
  const onWatch = vi.fn();
  const props = {
    channelId: "one",
    entries: [
      { id: "u", from: "user" as const, text: "Hello" },
      { id: "b", from: "bot" as const, text: "Hi" },
    ],
    onWatch,
    thinking: true,
  };
  const container = await render(props);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("1");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector(".stelis-chat-avatar")?.textContent).toBe(
    "NO",
  );
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(container.querySelector('[role="log"]')?.textContent).toBe(
    "HelloHinotes: session in progress…",
  );
  expect(
    container.querySelector(
      '.stelis-chat-bot-row[aria-current="true"] .stelis-chat-preview',
    )?.textContent,
  ).toBe("thinking…");
  await click(container.querySelector('[title="terminal"]'));
  expect(onWatch).toHaveBeenCalledOnce();
  await click(container.querySelector('[title="close chat"]'));
  expect(container.querySelector(".stelis-chat-badge")).toBeNull();
  await mounted!.unmount();
  mounted = undefined;
  const reloaded = await render(props);
  expect(reloaded.querySelector(".stelis-chat-badge")).toBeNull();
});

test("shows what the bot is doing as the status, and the bot at work under the last message", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      status({
        running: "s1",
        activity: "Bash: npm test",
      }),
    ),
  );
  const container = await render({
    channelId: "one",
    open: true,
    thinking: true,
    entries: [{ id: "u", from: "user", text: "Run the tests" }],
  });
  await click(container.querySelector(".stelis-chat-bot-row"));
  await vi.waitFor(() =>
    expect(
      container.querySelector(
        '.stelis-chat-bot-row[aria-current="true"] .stelis-chat-preview',
      )?.textContent,
    ).toBe("Bash: npm test"),
  );
  expect(container.querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Bash: npm test",
  );
  expect(
    container.querySelector('[role="log"] .stelis-chat-status-line')
      ?.textContent,
  ).toBe("notes: session in progress…");
});

test("a running tool call is the status, and the bot's message lists the tools its session ran under Used tools", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => status({ running: "s1" })),
  );
  const tool = (id: string, text: string, name: string, done: boolean) => ({
    id,
    from: "tool" as const,
    runId: "s1",
    text,
    tool: {
      name,
      status: done ? ("done" as const) : ("running" as const),
      input: {},
    },
  });
  const props = {
    channelId: "one",
    open: true,
    thinking: true,
    entries: [
      { id: "u", from: "user" as const, text: "Run the tests" },
      tool("t1", "Read: package.json", "Read", true),
      tool("t2", "Bash: npm test", "Bash", false),
    ],
  };
  const container = await render(props);
  expect(container.querySelector(".stelis-chat-badge")).toBeNull();
  await click(container.querySelector(".stelis-chat-bot-row"));
  await vi.waitFor(() =>
    expect(
      container.querySelector(
        '.stelis-chat-bot-row[aria-current="true"] .stelis-chat-preview',
      )?.textContent,
    ).toBe("Bash: npm test"),
  );
  expect(container.querySelector('[role="log"]')?.textContent).toBe(
    "Run the testsnotes: session in progress…",
  );

  await mounted!.unmount();
  const finished = await render({
    ...props,
    thinking: false,
    entries: [
      ...props.entries.slice(0, 2),
      tool("t2", "Bash: npm test", "Bash", true),
      { id: "b", from: "bot", runId: "s1", text: "The tests pass." },
    ],
  });
  await click(finished.querySelector(".stelis-chat-bot-row"));
  await click(finished.querySelector('[aria-label="Message options"]'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await click(
    [...finished.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Used tools",
    ) ?? null,
  );
  expect(
    [
      ...finished.querySelectorAll('article ul[aria-label="Used tools"] li'),
    ].map((line) => [
      line.querySelector('[role="img"]')?.getAttribute("aria-label"),
      line.textContent,
    ]),
  ).toEqual([
    ["done", "Read: package.json"],
    ["done", "Bash: npm test"],
  ]);
});

test("marks queued messages while the bot works, and interrupt stops the running session", async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    isCommand("stelis.StopChannel", url, init)
      ? done({ stopped: true })
      : status({
          running: "s1",
          queuedMessageIds: ["u2", "u3"],
        }),
  );
  vi.stubGlobal("fetch", fetch);
  const container = await render({
    channelId: "one",
    thinking: true,
    entries: [
      { id: "u1", from: "user", text: "First" },
      { id: "b1", from: "bot", text: "Working on it" },
      { id: "u2", from: "user", text: "Also this" },
      { id: "u3", from: "user", text: "And this" },
    ],
  });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  await vi.waitFor(() =>
    expect(container.querySelectorAll(".stelis-chat-queued")).toHaveLength(2),
  );
  expect(
    [...container.querySelectorAll(".stelis-chat-queued small")].map(
      (el) => el.textContent,
    ),
  ).toEqual([
    "queued until the bot finishesinterrupt",
    "queued until the bot finishes",
  ]);
  await click(container.querySelector(".stelis-chat-queued button"));
  await vi.waitFor(() =>
    expect(chatCalls(fetch).map(sent)).toContainEqual({
      kind: "command",
      type: "stelis.StopChannel",
      payload: { channelId: "one" },
    }),
  );
});

test("opens once and reuses the returned id before the event projection catches up", async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    isCommand("stelis.OpenChannel", url, init)
      ? done({ channelId: "new/chat" })
      : done(),
  );
  vi.stubGlobal("fetch", fetch);
  const container = await render();
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "  Hello  ");
  await submit(container.querySelector("form"));
  const calls = () => chatCalls(fetch);
  expect(sent(calls()[0])).toMatchObject({
    type: "stelis.OpenChannel",
    payload: { bot: "notes" },
  });
  expect(sent(calls()[1])).toMatchObject({
    type: "stelis.SendChannelMessage",
    payload: { bot: "notes", channelId: "new/chat", content: "Hello" },
  });
  expect(container.querySelector("textarea")?.value).toBe("");
  await typeMessage(container, "Again");
  await submit(container.querySelector("form"));
  expect(calls()).toHaveLength(3);
  expect(sent(calls()[2])).toMatchObject({
    type: "stelis.SendChannelMessage",
    payload: { channelId: "new/chat", content: "Again" },
  });
});

test("preserves the draft on failure and retries against the app's shared conversation", async () => {
  const openChat = vi.fn().mockResolvedValue("shared");
  let refused = false;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (!isCommand("stelis.SendChannelMessage", url, init) || refused) {
      return done();
    }
    refused = true;
    return rejected("Rejected");
  });
  vi.stubGlobal("fetch", fetch);
  const container = await render({ openChat, sendError: "Try again" });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "Keep this");
  await submit(container.querySelector("form"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Try again",
  );
  expect(container.querySelector("textarea")?.value).toBe("Keep this");
  await submit(container.querySelector("form"));
  expect(openChat).toHaveBeenCalledOnce();
  expect(chatCalls(fetch).map((call) => sent(call)?.payload)).toEqual([
    expect.objectContaining({ channelId: "shared", content: "Keep this" }),
    expect.objectContaining({ channelId: "shared", content: "Keep this" }),
  ]);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test("blocks sends during replay and while a request is pending", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const loading = await render({ open: true, draft: "Wait", catchingUp: true });
  await submit(loading.querySelector("form"));
  expect(chatCalls(fetch)).toHaveLength(0);
  await mounted!.unmount();
  mounted = undefined;
  let finish!: (response: Response) => void;
  fetch.mockImplementation(
    (url: string, init?: RequestInit) =>
      new Promise((resolve) => {
        if (isCommand("stelis.SendChannelMessage", url, init)) {
          finish = resolve;
        }
      }),
  );
  const container = await render({
    open: true,
    draft: "Send",
    channelId: "one",
  });
  await submit(container.querySelector("form"));
  await submit(container.querySelector("form"));
  expect(chatCalls(fetch)).toHaveLength(1);
  expect(container.querySelector("textarea")?.disabled).toBe(true);
  await act(async () => {
    finish(done());
  });
});

test("app actions and recipe suggestions update the controlled composer", async () => {
  function App() {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState("");
    return (
      <StelisProvider url="http://stelis.test">
        <button
          id="recipe"
          onClick={() => {
            setDraft("Check soup");
            setOpen(true);
          }}
        >
          recipe
        </button>
        <Chat
          bot="cookbook"
          entries={[]}
          catchingUp={false}
          open={open}
          onOpenChange={setOpen}
          draft={draft}
          onDraftChange={setDraft}
          suggestions={[{ label: "Edit", content: "Edit soup" }]}
        />
      </StelisProvider>
    );
  }
  mounted = await mount(<App />);
  await click(document.querySelector("#recipe"));
  expect(chatRoot().querySelector("textarea")?.value).toBe("Check soup");
  await click(chatRoot().querySelector(".stelis-chat-actions button"));
  expect(chatRoot().querySelector("textarea")?.value).toBe("Edit soup");
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  expect(chatRoot().querySelector('[role="dialog"]')).toBeNull();
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  expect(chatRoot().querySelector("textarea")?.value).toBe("Edit soup");
});

test("Enter sends, while Shift+Enter and IME composition keep editing", async () => {
  const fetch = vi.fn(async () => done());
  vi.stubGlobal("fetch", fetch);
  const container = await render({ open: true, channelId: "one" });
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "Hello");
  const textarea = container.querySelector("textarea")!;
  for (const options of [{ shiftKey: true }, { isComposing: true }]) {
    await press(textarea, "Enter", options);
  }
  expect(chatCalls(fetch)).toHaveLength(0);
  await press(textarea, "Enter");
  expect(chatCalls(fetch)).toHaveLength(1);
});

test("opens the first bot and only marks its conversation as read", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const container = await render({
    bots: [
      {
        bot: "notes",
        title: "Notes",
        channelId: "notes-chat",
        catchingUp: false,
        entries: [{ id: "n1", from: "bot", text: "Your summary is ready." }],
      },
      {
        bot: "cookbook",
        title: "Cookbook",
        channelId: "cookbook-chat",
        catchingUp: false,
        entries: [{ id: "c1", from: "bot", text: "Try the tomato soup." }],
      },
    ],
  });
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("2");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(
    container.querySelector('[role="dialog"]')?.getAttribute("aria-label"),
  ).toBe("Notes");
  expect(container.querySelector('[role="log"]')?.textContent).toBe(
    "Your summary is ready.",
  );
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(2);
  expect(container.querySelectorAll(".stelis-chat-row-unread")).toHaveLength(1);
  expect(
    container.querySelectorAll(".stelis-chat-preview")[1]?.textContent,
  ).toBe("Try the tomato soup.");
  expect(localStorage.getItem("stelis.chat.notes.read:notes-chat")).toBe("1");
  expect(
    localStorage.getItem("stelis.chat.cookbook.read:cookbook-chat"),
  ).toBeNull();
  await click(container.querySelector('[title="close chat"]'));
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("1");
  expect(chatCalls(fetch)).toHaveLength(0);
});

test("shows an empty bot list without a composer", async () => {
  const container = await render({ open: true, bots: [] });
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "No bots available.",
  );
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelector("input")).toBeNull();
});

test.each([false, true])(
  "scrolls to the latest message when opening bots (initially open: %s)",
  async (initiallyOpen) => {
    const height = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockReturnValue(1200);
    try {
      const container = await render({
        ...(initiallyOpen ? { open: true } : {}),
        bots: ["notes", "cookbook"].map((bot) => ({
          bot,
          catchingUp: false,
          entries: [
            {
              id: `${bot}-last`,
              from: "bot" as const,
              text: `Latest ${bot} message`,
            },
          ],
        })),
      });
      if (!initiallyOpen) {
        await click(container.querySelector(".stelis-chat-launcher"));
      }
      const messages = () =>
        container.querySelector<HTMLElement>('[role="log"]')!;
      expect(messages().scrollTop).toBe(1200);

      messages().scrollTop = 0;
      await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
      expect(messages().textContent).toBe("Latest cookbook message");
      expect(messages().scrollTop).toBe(1200);
      await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
      expect(messages().textContent).toBe("Latest notes message");
      expect(messages().scrollTop).toBe(1200);

      if (!initiallyOpen) {
        await click(container.querySelector('[title="close chat"]'));
        await click(container.querySelector(".stelis-chat-launcher"));
        expect(messages().scrollTop).toBe(1200);
      }
    } finally {
      height.mockRestore();
    }
  },
);

test("keeps each bot's draft and newly opened chat through navigation and closing", async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    isCommand("stelis.OpenChannel", url, init)
      ? done({ channelId: "notes-new" })
      : done(),
  );
  vi.stubGlobal("fetch", fetch);
  const calls = () => chatCalls(fetch);
  const container = await render({
    bots: [
      { bot: "notes", catchingUp: false, entries: [] },
      {
        bot: "cookbook",
        channelId: "cookbook-shared",
        catchingUp: false,
        entries: [],
      },
    ],
  });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Notes draft");
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  expect(container.querySelector("textarea")?.value).toBe("");
  await typeMessage(container, "Cookbook draft");
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("Notes draft");
  await submit(container.querySelector("form"));
  expect(sent(calls()[0])).toMatchObject({
    type: "stelis.OpenChannel",
    payload: { bot: "notes" },
  });
  expect(sent(calls()[1])?.payload).toMatchObject({
    bot: "notes",
    channelId: "notes-new",
  });
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  expect(container.querySelector("textarea")?.value).toBe("Cookbook draft");
  await submit(container.querySelector("form"));
  expect(sent(calls()[2])?.payload).toMatchObject({
    bot: "cookbook",
    channelId: "cookbook-shared",
  });
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Again");
  await click(container.querySelector('[title="close chat"]'));
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector("textarea")?.value).toBe("Again");
  await submit(container.querySelector("form"));
  expect(calls()).toHaveLength(4);
  expect(sent(calls()[3])?.payload).toMatchObject({
    bot: "notes",
    channelId: "notes-new",
  });
});

test("finishing a send after switching bots leaves the other bot's draft untouched", async () => {
  let finish!: (response: Response) => void;
  const fetch = vi.fn(
    (url: string, init?: RequestInit) =>
      new Promise<Response>((resolve) => {
        if (isCommand("stelis.SendChannelMessage", url, init)) {
          finish = resolve;
        }
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const container = await render({
    open: true,
    bots: [
      { bot: "notes", channelId: "notes-chat", catchingUp: false, entries: [] },
      {
        bot: "cookbook",
        channelId: "cookbook-chat",
        catchingUp: false,
        entries: [],
      },
    ],
  });
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Send notes");
  await submit(container.querySelector("form"));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  await typeMessage(container, "Keep cooking");
  await act(async () => {
    finish(done());
  });
  expect(container.querySelector("textarea")?.value).toBe("Keep cooking");
  expect(container.querySelector("textarea")?.disabled).toBe(false);
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("");
  expect(chatCalls(fetch)).toHaveLength(1);
});

test("keeps the bot list visible while switching conversations directly", async () => {
  const container = await render({
    open: true,
    bots: [
      {
        bot: "notes",
        catchingUp: false,
        entries: [{ id: "n", from: "bot", text: "Notes reply" }],
      },
      {
        bot: "cookbook",
        catchingUp: false,
        entries: [{ id: "c", from: "bot", text: "Cookbook reply" }],
      },
    ],
  });
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Keep notes draft");
  expect(
    container.querySelectorAll(".stelis-chat-sidebar .stelis-chat-bot-row"),
  ).toHaveLength(2);
  expect(
    container.querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("notes");
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  expect(container.querySelector('[role="log"]')?.textContent).toBe(
    "Cookbook reply",
  );
  expect(container.querySelector("textarea")?.value).toBe("");
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("Keep notes draft");
});

test("Escape dismisses the modal and restores focus to the launcher", async () => {
  const container = await render();
  const launcher = container.querySelector<HTMLButtonElement>(
    ".stelis-chat-launcher",
  )!;
  await click(launcher);
  const dialog = container.querySelector('[role="dialog"]')!;
  expect(dialog.hasAttribute("data-open")).toBe(true);
  expect(chatRoot().activeElement).toBe(container.querySelector("textarea"));
  await press(dialog, "Escape");
  expect(chatRoot().querySelector('[role="dialog"]')).toBeNull();
  await settle(1);
  expect(chatRoot().activeElement).toBe(launcher);
  expect(launcher.getAttribute("aria-expanded")).toBe("false");
});

test("the bar launcher renders where the chat is placed, beside the stelis version", async () => {
  const container = await render({ launcher: "bar" });
  expect(
    mounted!.container.contains(document.querySelector("stelis-chat")),
  ).toBe(true);
  expect(container.querySelector(".stelis-chat-version")?.textContent).toMatch(
    /^stelis v\d/,
  );
  await click(
    container.querySelector(".stelis-chat-bar .stelis-chat-launcher"),
  );
  expect(
    container.querySelector('[role="dialog"]')?.hasAttribute("data-open"),
  ).toBe(true);
});

test("the bar takes its look from the status bar style of the served UI", async () => {
  const host = globalThis as unknown as Record<string, unknown>;
  host[SERVED_UI] = {
    url: "http://stelis.test",
    statusBar: { background: "none", border: "none", versionOpacity: 0.5 },
  };
  try {
    const container = await render({ launcher: "bar" });
    const bar = container.querySelector<HTMLElement>(".stelis-chat-bar")!;
    expect(bar.style.background).toContain("none");
    expect(bar.style.borderTop).toContain("none");
    expect(
      container.querySelector<HTMLElement>(".stelis-chat-version")!.style
        .opacity,
    ).toBe("0.5");
  } finally {
    delete host[SERVED_UI];
  }
});

test("the button launcher keeps the chat out of the app's own layout", async () => {
  const container = await render();
  expect(document.querySelector("stelis-chat")?.parentElement).toBe(
    document.body,
  );
  expect(container.querySelector(".stelis-chat-bar")).toBeNull();
});

test("without a launcher the app opens and closes the chat", async () => {
  const onOpenChange = vi.fn();
  const container = await render({
    launcher: "none",
    open: true,
    onOpenChange,
  });
  expect(container.querySelector(".stelis-chat-launcher")).toBeNull();
  expect(container.querySelector(".stelis-chat-bar")).toBeNull();
  const dialog = container.querySelector('[role="dialog"]')!;
  expect(dialog.hasAttribute("data-open")).toBe(true);
  await press(dialog, "Escape");
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
});

test("the page chat fills the page with no launcher, dialog or close button, and stays on Escape", async () => {
  const container = await render({ launcher: "page" });
  expect(container.querySelector(".stelis-chat-launcher")).toBeNull();
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  const panel = container.querySelector("main.stelis-chat-page")!;
  expect(panel.querySelector(".stelis-chat-navigation")).not.toBeNull();
  await press(panel, "Escape");
  expect(container.querySelector("main.stelis-chat-page")).not.toBeNull();
});

test("without its navigation the chat draws no column of screens, and ShowChat still opens Workflows and Settings", async () => {
  const onShow = vi.fn();
  const container = await render({
    launcher: "page",
    navigation: false,
    onShow,
  });
  const panel = container.querySelector("main.stelis-chat-page")!;
  expect(panel.querySelector(".stelis-chat-navigation")).toBeNull();
  expect(panel.classList.contains("stelis-chat-without-navigation")).toBe(true);
  expect(
    panel.firstElementChild?.classList.contains("stelis-chat-screen"),
  ).toBe(true);

  await dispatchChat("stelis.ShowChat", { screen: "workflows" });
  await settle();
  expect(
    container.querySelector(".stelis-chat-workflows-screen"),
  ).not.toBeNull();
  expect(onShow).toHaveBeenLastCalledWith({ screen: "workflows" });

  await dispatchChat("stelis.ShowChat", { screen: "settings" });
  await settle();
  expect(container.querySelector(".stelis-chat-settings")).not.toBeNull();
  expect(onShow).toHaveBeenLastCalledWith({ screen: "settings" });
});

test("the dialog leaves out its column of screens too", async () => {
  const container = await render({ open: true, navigation: false });
  const dialog = container.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector(".stelis-chat-navigation")).toBeNull();
  expect(dialog.classList.contains("stelis-chat-without-navigation")).toBe(
    true,
  );
  expect(dialog.querySelector(".stelis-chat-bot-row")).not.toBeNull();
});

test("puts the toolbar over the conversation, with no sessions panel", async () => {
  const container = await render({ open: true });
  await click(container.querySelector(".stelis-chat-bot-row"));
  const toolbar = container.querySelector(
    ".stelis-chat-workspace > .stelis-chat-toolbar",
  );
  expect(toolbar?.querySelector('[aria-label="close chat"]')).not.toBeNull();
  expect(
    container.querySelectorAll('.stelis-chat-panel [aria-label="close chat"]'),
  ).toHaveLength(1);
  expect(
    container.querySelector(".stelis-chat-conversation > header"),
  ).toBeNull();
  expect(container.querySelector(".stelis-chat-workspace > aside")).toBeNull();
  expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1);
});

test("keyboard resizing respects the minimum width and reserves space for messages", async () => {
  const container = await render({ open: true });
  await click(container.querySelector(".stelis-chat-bot-row"));
  const panel = container.querySelector<HTMLElement>(".stelis-chat-panel")!;
  const bots = container.querySelector<HTMLElement>(".stelis-chat-sidebar")!;
  Object.defineProperty(
    container.querySelector(".stelis-chat-screen"),
    "clientWidth",
    {
      value: 1200,
    },
  );
  Object.defineProperty(bots, "clientWidth", {
    get: () =>
      parseInt(panel.style.getPropertyValue("--stelis-chat-bots-width")) || 248,
  });
  bots.getBoundingClientRect = () => ({ width: bots.clientWidth }) as DOMRect;
  const key = (key: string) =>
    press(container.querySelector('[aria-label="Resize bots panel"]'), key);
  await key("ArrowRight");
  expect(panel.style.getPropertyValue("--stelis-chat-bots-width")).toBe(
    "258px",
  );
  await key("Home");
  expect(bots.clientWidth).toBe(180);
  await key("End");
  expect(bots.clientWidth).toBe(920);
});

test("opens Chat first and preserves the selected bot and draft through Settings", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ plugins: [] })),
  );
  const container = await render();
  await click(container.querySelector(".stelis-chat-launcher"));
  const navigation = container.querySelector(".stelis-chat-navigation")!;
  const [chat, runs, settings] = navigation.querySelectorAll("button");
  expect(
    [chat, runs, settings].map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Chat", "Workflows", "Settings"]);
  expect(chat.getAttribute("aria-current")).toBe("page");
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "Keep this draft");
  await click(settings);
  expect(settings.getAttribute("aria-current")).toBe("page");
  expect(
    container.querySelector<HTMLElement>(".stelis-chat-screen")?.hidden,
  ).toBe(true);
  expect(
    container.querySelector(".stelis-chat-settings strong")?.textContent,
  ).toBe("Settings");
  await click(chat);
  expect(
    container.querySelector<HTMLElement>(".stelis-chat-screen")?.hidden,
  ).toBe(false);
  expect(container.querySelector("textarea")?.value).toBe("Keep this draft");
  expect(
    container.querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("notes");
  await click(settings);
  await click(
    container.querySelector('.stelis-chat-settings [aria-label="close chat"]'),
  );
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(
    container
      .querySelector('.stelis-chat-navigation [aria-label="Chat"]')
      ?.getAttribute("aria-current"),
  ).toBe("page");
  expect(container.querySelector(".stelis-chat-settings")).toBeNull();
});

test("stelis.ShowChat opens the chat on the screen it names and stelis.CloseChat closes it", async () => {
  const container = await render();
  await dispatchChat("stelis.ShowChat", { screen: "settings" });
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(
    container
      .querySelector('.stelis-chat-navigation [aria-label="Settings"]')
      ?.getAttribute("aria-current"),
  ).toBe("page");
  await dispatchChat("stelis.CloseChat");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(
    container
      .querySelector('.stelis-chat-navigation [aria-label="Chat"]')
      ?.getAttribute("aria-current"),
  ).toBe("page");
});

test("a controlled chat asks the app to open and close it for stelis.ShowChat and stelis.CloseChat", async () => {
  const changes: boolean[] = [];
  function App() {
    const [open, setOpen] = useState(false);
    return (
      <StelisProvider url="http://stelis.test">
        <Chat
          bot="notes"
          entries={[]}
          catchingUp={false}
          open={open}
          onOpenChange={(value) => {
            changes.push(value);
            setOpen(value);
          }}
        />
      </StelisProvider>
    );
  }
  mounted = await mount(<App />);
  await dispatchChat("stelis.ShowChat", { screen: "workflows" });
  expect(chatRoot().querySelector('[role="dialog"]')).not.toBeNull();
  expect(
    chatRoot()
      .querySelector('.stelis-chat-navigation [aria-label="Workflows"]')
      ?.getAttribute("aria-current"),
  ).toBe("page");
  await dispatchChat("stelis.CloseChat");
  expect(chatRoot().querySelector('[role="dialog"]')).toBeNull();
  expect(changes).toEqual([true, false]);
});

test("attachment-only sends retain files after failure and clear them after success", async () => {
  let fail = true;
  const bodies: FormData[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/messages")) {
      bodies.push(init!.body as FormData);
      expect(new Headers(init!.headers).has("authorization")).toBe(false);
      return fail
        ? json({ error: { message: "Upload failed" } }, 413)
        : json({ messageId: "sent" }, 202);
    }
    if (isCommand("stelis.OpenChannel", url, init)) {
      return done({ channelId: "new" });
    }
    return status({});
  });
  vi.stubGlobal("fetch", fetch);
  const container = await render({ open: true });
  await click(container.querySelector(".stelis-chat-bot-row"));
  const input =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const picker = vi.spyOn(input, "click");
  const add = container.querySelector('[aria-label="Add to message"]')!;
  expect(add.getAttribute("aria-haspopup")).toBe("menu");
  await click(add);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  const attach = container.querySelector('[role="menuitem"]');
  expect(attach?.textContent).toBe("Attach file");
  await click(attach);
  expect(picker).toHaveBeenCalledOnce();
  picker.mockRestore();
  const file = new File(["hello"], "notes.txt", { type: "text/plain" });
  await act(async () => {
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(
    container.querySelector<HTMLButtonElement>('button[type="submit"]')!
      .disabled,
  ).toBe(false);
  await submit(container.querySelector("form"));
  await settle();
  expect(
    container.querySelector(".stelis-chat-pending-files")?.textContent,
  ).toContain("notes.txt");
  expect(bodies[0].get("content")).toBe("");
  expect((bodies[0].get("files") as File).name).toBe("notes.txt");
  fail = false;
  await submit(container.querySelector("form"));
  await settle();
  expect(container.querySelector(".stelis-chat-pending-files")).toBeNull();
  expect(
    chatCalls(fetch).filter(
      (call) => sent(call)?.type === "stelis.OpenChannel",
    ),
  ).toHaveLength(1);
});

test("dropped files can be removed and queued attachment cards link to downloads", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      status({
        running: "s1",
        queuedMessageIds: ["queued"],
      }),
    ),
  );
  const attachment = {
    attachmentId: "file",
    filename: "draft.pdf",
    mediaType: "application/pdf",
    size: 42,
  };
  const container = await render({
    open: true,
    channelId: "one",
    thinking: true,
    entries: [
      { id: "normal", from: "user", text: "", attachments: [attachment] },
      { id: "queued", from: "user", text: "", attachments: [attachment] },
    ],
  });
  await click(container.querySelector(".stelis-chat-bot-row"));
  await settle();
  const links = container.querySelectorAll<HTMLAnchorElement>(
    ".stelis-chat-attachment",
  );
  expect(links).toHaveLength(2);
  expect(links[0].href).toBe(
    "http://stelis.test/api/channels/one/attachments/file",
  );
  expect(links[0].download).toBe("draft.pdf");
  expect(
    container.querySelector(".stelis-chat-queued .stelis-chat-attachment"),
  ).not.toBeNull();
  await act(async () => {
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: { files: [new File(["x"], "drop.txt")] },
    });
    container.querySelector("form")!.dispatchEvent(drop);
  });
  expect(
    container.querySelector(".stelis-chat-pending-files")?.textContent,
  ).toContain("drop.txt");
  await click(container.querySelector('[aria-label="Remove file: drop.txt"]'));
  expect(container.querySelector(".stelis-chat-pending-files")).toBeNull();
});

test.each([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
])(
  "%s attachments show previews and open a fullscreen viewer",
  async (mediaType) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => status({})),
    );
    const container = await render({
      open: true,
      channelId: "one",
      entries: [
        {
          id: "image",
          from: "user",
          text: "",
          attachments: [
            {
              attachmentId: "picture",
              filename: "Photo",
              mediaType,
              size: 42,
            },
          ],
        },
      ],
    });
    await click(container.querySelector(".stelis-chat-bot-row"));
    const thumbnail = container.querySelector<HTMLImageElement>(
      ".stelis-chat-attachment img",
    );
    expect(thumbnail?.src).toBe(
      "http://stelis.test/api/channels/one/attachments/picture",
    );
    expect(thumbnail?.alt).toBe("Photo");
    const trigger = container.querySelector("button.stelis-chat-attachment");
    await click(trigger);
    const viewer = container.querySelector(".stelis-chat-image-viewer");
    expect(viewer?.getAttribute("role")).toBe("dialog");
    expect(viewer?.querySelector("img")?.src).toBe(thumbnail?.src);
    await click(viewer!.querySelector('[aria-label="Close image"]'));
    expect(container.querySelector(".stelis-chat-image-viewer")).toBeNull();
    await click(trigger);
    await press(container.querySelector(".stelis-chat-image-viewer"), "Escape");
    expect(container.querySelector(".stelis-chat-image-viewer")).toBeNull();
  },
);

test("an image that cannot load falls back to a download", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => status({})),
  );
  const container = await render({
    open: true,
    channelId: "one",
    entries: [
      {
        id: "image",
        from: "user",
        text: "",
        attachments: [
          {
            attachmentId: "picture",
            filename: "Photo.heic",
            mediaType: "image/heic",
            size: 42,
          },
        ],
      },
    ],
  });
  await click(container.querySelector(".stelis-chat-bot-row"));
  await act(async () => {
    container
      .querySelector(".stelis-chat-attachment img")!
      .dispatchEvent(new Event("error"));
  });
  const link = container.querySelector<HTMLAnchorElement>(
    "a.stelis-chat-attachment",
  );
  expect(link?.download).toBe("Photo.heic");
  expect(link?.href).toBe(
    "http://stelis.test/api/channels/one/attachments/picture",
  );
});

test("completion messages count in previews and unread counts; blank bot entries stay hidden", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ runs: [] })));
  const entries = [
    { id: "ordinary", from: "bot" as const, text: "Session finished" },
    { id: "empty", from: "bot" as const, text: "" },
    {
      id: "attachment",
      from: "bot" as const,
      text: "",
      attachments: [
        {
          attachmentId: "file",
          filename: "notes.txt",
          mediaType: "text/plain",
          size: 1,
        },
      ],
    },
    {
      id: "notice",
      from: "bot" as const,
      text: "Session finished",
      notice: "session-finished" as const,
    },
    { id: "whitespace", from: "bot" as const, text: " \n " },
  ];
  const props = { channelId: "notice-chat", entries };
  const container = await render(props);
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("3");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Session finished",
  );
  await click(container.querySelector(".stelis-chat-bot-row"));
  const notes = container.querySelectorAll('[role="log"] article');
  expect(notes).toHaveLength(3);
  expect(notes[0]?.textContent).toBe("Session finished");
  expect(notes[1]?.textContent).toContain("notes.txt");
  expect(notes[2]?.textContent).toBe("Session finished");
  await click(container.querySelector('[title="close chat"]'));
  expect(container.querySelector(".stelis-chat-badge")).toBeNull();
  await mounted!.unmount();
  mounted = undefined;
  const reloaded = await render(props);
  expect(reloaded.querySelector(".stelis-chat-badge")).toBeNull();
});

test("a reply quotes the message it answers above its own, and Reply sends the next message as a reply to the one picked", async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    isCommand("stelis.SendChannelMessage", url, init) ? done() : status({}),
  );
  vi.stubGlobal("fetch", fetch);
  const container = await render({
    channelId: "one",
    open: true,
    entries: [
      { id: "plan", from: "user", text: "Plan the trip" },
      { id: "ask", from: "bot", text: "Which dates?\nAny weekend works." },
      { id: "dates", from: "user", text: "Next week", replyTo: "ask" },
    ],
  });
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(
    container
      .querySelector('[aria-label^="In reply to"]')
      ?.getAttribute("aria-label"),
  ).toBe("In reply to: Which dates?");

  const [, ask] = container.querySelectorAll(".stelis-chat-note");
  const scrolled = vi.fn();
  ask!.scrollIntoView = scrolled;
  await click(container.querySelector('[aria-label^="In reply to"]'));
  expect(scrolled).toHaveBeenCalledOnce();

  await click(ask!.querySelector('[aria-label="Reply"]'));
  expect(container.querySelector(".stelis-chat-replying")?.textContent).toBe(
    "Replying to notes Which dates?",
  );
  await type(container.querySelector("textarea"), "Friday to Sunday");
  await submit(container.querySelector(".stelis-chat-compose"));

  expect(chatCalls(fetch).map(sent)).toContainEqual({
    kind: "command",
    type: "stelis.SendChannelMessage",
    payload: {
      bot: "notes",
      channelId: "one",
      content: "Friday to Sunday",
      replyTo: "ask",
    },
  });
  expect(container.querySelector(".stelis-chat-replying")).toBeNull();
});
