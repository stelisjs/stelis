// @vitest-environment happy-dom

import { act, useState } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, submit, type as typeInput, type Mounted } from "../../../test/helpers/react.js";
import { Chat, type ChatProps, StelisProvider } from "../index.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
  localStorage.clear();
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

async function render(props: Partial<ChatProps> = {}) {
  mounted = await mount(<StelisProvider url="http://stelis.test">
    <Chat bot="notes" entries={[]} catchingUp={false} {...props} />
  </StelisProvider>);
  return mounted.container;
}

async function typeMessage(container: HTMLElement, value: string) {
  const textarea = container.querySelector("textarea")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

test("shows a configured avatar in the bot list and conversation header", async () => {
  const container = await render({ open: true, bot: "Guesteau", avatar: "/chef.svg" });
  const preview = container.querySelector(".stelis-chat-bot-row .stelis-chat-avatar img");
  expect(preview?.getAttribute("src")).toBe("/chef.svg");
  expect(preview?.getAttribute("alt")).toBe("");
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(container.querySelector(".stelis-chat-header .stelis-chat-avatar img")?.getAttribute("src")).toBe("/chef.svg");
  expect(container.querySelector(".stelis-chat-title strong")?.textContent).toBe("Guesteau");
});

test("opens the floating panel, remembers read replies, and opens a session terminal", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ waitingForMessage: false })));
  const onWatch = vi.fn();
  const props = { chatId: "one", entries: [
    { id: "u", from: "user" as const, text: "Hello" },
    { id: "b", from: "bot" as const, text: "Hi" },
  ], onWatch, thinking: true };
  const container = await render(props);
  expect(container.querySelector("section")?.hidden).toBe(true);
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("1");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector(".stelis-chat-avatar")?.textContent).toBe("NO");
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(container.querySelector('[role="log"]')?.textContent).toBe("HelloHi");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("thinking…");
  await click(container.querySelector('[title="terminal"]'));
  expect(onWatch).toHaveBeenCalledOnce();
  await click(container.querySelector('[title="close chat"]'));
  expect(container.querySelector(".stelis-chat-badge")).toBeNull();
  await mounted!.unmount();
  mounted = undefined;
  const reloaded = await render(props);
  expect(reloaded.querySelector(".stelis-chat-badge")).toBeNull();
});

test("marks queued messages while the bot works, and interrupt stops the running session", async () => {
  const fetch = vi.fn(async (url: string) => url.endsWith("/stop")
    ? json({ stopped: true })
    : json({ waitingForMessage: false, running: "s1", queuedMessageIds: ["u2", "u3"] }));
  vi.stubGlobal("fetch", fetch);
  const container = await render({ chatId: "one", thinking: true, entries: [
    { id: "u1", from: "user", text: "First" },
    { id: "b1", from: "bot", text: "Working on it" },
    { id: "u2", from: "user", text: "Also this" },
    { id: "u3", from: "user", text: "And this" },
  ] });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  await vi.waitFor(() => expect(container.querySelectorAll(".stelis-chat-queued")).toHaveLength(2));
  expect([...container.querySelectorAll(".stelis-chat-queued small")].map(el => el.textContent))
    .toEqual(["queued until the bot finishesinterrupt", "queued until the bot finishes"]);
  await click(container.querySelector(".stelis-chat-queued button"));
  await vi.waitFor(() => expect(fetch.mock.calls.some(call => String(call[0]).endsWith("/api/chats/one/stop"))).toBe(true));
});

test("opens once and reuses the returned id before the event projection catches up", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ chatId: "new/chat" }))
    .mockResolvedValue(json({}));
  vi.stubGlobal("fetch", fetch);
  const container = await render();
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "  Hello  ");
  await submit(container.querySelector("form"));
  expect(fetch.mock.calls[0][0]).toBe("http://stelis.test/api/bots/notes/chats");
  expect(fetch.mock.calls[1][0]).toBe("http://stelis.test/api/chats/new%2Fchat/messages");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ content: "Hello" });
  expect(container.querySelector("textarea")?.value).toBe("");
  await typeMessage(container, "Again");
  await submit(container.querySelector("form"));
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[2][0]).toBe("http://stelis.test/api/chats/new%2Fchat/messages");
});

test("preserves the draft on failure and retries against the app's shared conversation", async () => {
  const openChat = vi.fn().mockResolvedValue("shared");
  const fetch = vi.fn().mockResolvedValueOnce(json({ error: { message: "Rejected" } }, 500))
    .mockResolvedValue(json({}));
  vi.stubGlobal("fetch", fetch);
  const container = await render({ openChat, allowNewChat: false, sendError: "Try again" });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(container.querySelector('[title="new chat"]')).toBeNull();
  await typeMessage(container, "Keep this");
  await submit(container.querySelector("form"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Try again");
  expect(container.querySelector("textarea")?.value).toBe("Keep this");
  await submit(container.querySelector("form"));
  expect(openChat).toHaveBeenCalledOnce();
  expect(fetch.mock.calls.every(call => call[0] === "http://stelis.test/api/chats/shared/messages")).toBe(true);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test("blocks sends during replay and while a request is pending", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const loading = await render({ open: true, draft: "Wait", catchingUp: true });
  await submit(loading.querySelector("form"));
  expect(fetch).not.toHaveBeenCalled();
  await mounted!.unmount();
  mounted = undefined;
  let finish!: (response: Response) => void;
  fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const container = await render({ open: true, draft: "Send", chatId: "one" });
  await submit(container.querySelector("form"));
  await submit(container.querySelector("form"));
  expect(fetch).toHaveBeenCalledOnce();
  expect(container.querySelector("textarea")?.disabled).toBe(true);
  await act(async () => { finish(json({})); });
});

test("app actions and recipe suggestions update the controlled composer", async () => {
  function App() {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState("");
    return <StelisProvider url="http://stelis.test">
      <button id="recipe" onClick={() => { setDraft("Check soup"); setOpen(true); }}>recipe</button>
      <Chat bot="cookbook" entries={[]} catchingUp={false} open={open} onOpenChange={setOpen}
        draft={draft} onDraftChange={setDraft} suggestions={[{ label: "Edit", content: "Edit soup" }]} />
    </StelisProvider>;
  }
  mounted = await mount(<App />);
  await click(mounted.container.querySelector("#recipe"));
  expect(mounted.container.querySelector("textarea")?.value).toBe("Check soup");
  await click(mounted.container.querySelector(".stelis-chat-actions button"));
  expect(mounted.container.querySelector("textarea")?.value).toBe("Edit soup");
  await click(mounted.container.querySelector(".stelis-chat-launcher"));
  expect(mounted.container.querySelector("section")?.hidden).toBe(true);
  await click(mounted.container.querySelector(".stelis-chat-launcher"));
  expect(mounted.container.querySelector("textarea")).toBeNull();
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  expect(mounted.container.querySelector("textarea")?.value).toBe("Edit soup");
});

test("Enter sends, while Shift+Enter and IME composition keep editing", async () => {
  const fetch = vi.fn().mockResolvedValue(json({}));
  vi.stubGlobal("fetch", fetch);
  const container = await render({ open: true, chatId: "one" });
  await click(container.querySelector(".stelis-chat-bot-row"));
  await typeMessage(container, "Hello");
  const textarea = container.querySelector("textarea")!;
  for (const options of [{ shiftKey: true }, { isComposing: true }]) {
    await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...options })); });
  }
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(fetch).toHaveBeenCalledOnce();
});

test("starts with bot previews and only marks the selected conversation as read", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const container = await render({ bots: [
    { bot: "notes", title: "Notes", chatId: "notes-chat", catchingUp: false,
      entries: [{ id: "n1", from: "bot", text: "Your summary is ready." }] },
    { bot: "cookbook", title: "Cookbook", chatId: "cookbook-chat", catchingUp: false,
      entries: [{ id: "c1", from: "bot", text: "Try the tomato soup." }] },
  ] });
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("2");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector("section")?.getAttribute("aria-label")).toBe("Bots");
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(2);
  expect(container.querySelectorAll(".stelis-chat-row-unread")).toHaveLength(2);
  expect(container.querySelector(".stelis-chat-preview")?.textContent).toBe("Your summary is ready.");
  expect(localStorage.getItem("stelis.chat.notes.read:notes-chat")).toBeNull();
  await click(container.querySelector(".stelis-chat-bot-row"));
  expect(container.querySelector('[role="log"]')?.textContent).toBe("Your summary is ready.");
  expect(localStorage.getItem("stelis.chat.notes.read:notes-chat")).toBe("1");
  expect(localStorage.getItem("stelis.chat.cookbook.read:cookbook-chat")).toBeNull();
  await click(container.querySelector('[aria-label="Back to bots"]'));
  expect(container.querySelectorAll(".stelis-chat-row-unread")).toHaveLength(1);
  await click(container.querySelector('[title="close chat"]'));
  expect(container.querySelector(".stelis-chat-badge")?.textContent).toBe("1");
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(2);
  expect(fetch).not.toHaveBeenCalled();
});

test("searches bots by display name or id and shows an empty result", async () => {
  const container = await render({ open: true, bots: [
    { bot: "notes", title: "Notebook", catchingUp: false, entries: [] },
    { bot: "cookbook", title: "Kitchen", catchingUp: false, thinking: true, entries: [] },
  ] });
  const search = container.querySelector('input[type="search"]');
  await typeInput(search, "  COOKBOOK  ");
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(container.querySelector(".stelis-chat-bot-row strong")?.textContent).toBe("Kitchen");
  expect(container.querySelector(".stelis-chat-preview")?.textContent).toBe("thinking…");
  await typeInput(search, "Notebook");
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await typeInput(search, "missing");
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(0);
  expect(container.querySelector('[role="status"]')?.textContent).toBe("No bots found.");
  await typeInput(search, "");
  expect(container.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(2);
});

test("shows an empty bot list without a composer", async () => {
  const container = await render({ open: true, bots: [] });
  expect(container.querySelector('[role="status"]')?.textContent).toBe("No bots available.");
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelector("input")).toBeNull();
});

test("keeps each bot's draft and newly opened chat through navigation and closing", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ chatId: "notes-new" })).mockResolvedValue(json({}));
  vi.stubGlobal("fetch", fetch);
  const container = await render({ bots: [
    { bot: "notes", catchingUp: false, entries: [] },
    { bot: "cookbook", chatId: "cookbook-shared", catchingUp: false, entries: [] },
  ] });
  await click(container.querySelector(".stelis-chat-launcher"));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Notes draft");
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  expect(container.querySelector("textarea")?.value).toBe("");
  await typeMessage(container, "Cookbook draft");
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("Notes draft");
  await submit(container.querySelector("form"));
  expect(fetch.mock.calls[0][0]).toBe("http://stelis.test/api/bots/notes/chats");
  expect(fetch.mock.calls[1][0]).toBe("http://stelis.test/api/chats/notes-new/messages");
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  expect(container.querySelector("textarea")?.value).toBe("Cookbook draft");
  await submit(container.querySelector("form"));
  expect(fetch.mock.calls[2][0]).toBe("http://stelis.test/api/chats/cookbook-shared/messages");
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Again");
  await click(container.querySelector('[title="close chat"]'));
  await click(container.querySelector(".stelis-chat-launcher"));
  expect(container.querySelector("textarea")).toBeNull();
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("Again");
  await submit(container.querySelector("form"));
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch.mock.calls[3][0]).toBe("http://stelis.test/api/chats/notes-new/messages");
});

test("finishing a send after switching bots leaves the other bot's draft untouched", async () => {
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const container = await render({ open: true, bots: [
    { bot: "notes", chatId: "notes-chat", catchingUp: false, entries: [] },
    { bot: "cookbook", chatId: "cookbook-chat", catchingUp: false, entries: [] },
  ] });
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  await typeMessage(container, "Send notes");
  await submit(container.querySelector("form"));
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[1]);
  await typeMessage(container, "Keep cooking");
  await act(async () => { finish(json({})); });
  expect(container.querySelector("textarea")?.value).toBe("Keep cooking");
  expect(container.querySelector("textarea")?.disabled).toBe(false);
  await click(container.querySelector('[aria-label="Back to bots"]'));
  await click(container.querySelectorAll(".stelis-chat-bot-row")[0]);
  expect(container.querySelector("textarea")?.value).toBe("");
  expect(fetch).toHaveBeenCalledOnce();
});
