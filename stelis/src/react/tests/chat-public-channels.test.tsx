// @vitest-environment happy-dom
import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
import { json } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      json({
        bots: [{ id: "scout", name: "Scout" }],
        templates: [],
        plugins: [],
        queuedMessageIds: [],
      }),
    ),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const planning = envelope(1, "stelis.ChannelOpened", {
  channelId: "planning",
  name: "planning",
  bots: [{ bot: "scout", notify: "all" }],
});

const article = (position: number, channelId: string, name: string) =>
  envelope(position, "stelis.ChannelOpened", {
    channelId,
    name,
    bots: [],
    public: true,
  });

const received = (
  position: number,
  channelId: string,
  messageId: string,
  content: string,
) =>
  envelope(position, "stelis.ChannelMessageReceived", {
    channelId,
    messageId,
    content,
    mentions: [],
  });

async function render(...events: ReturnType<typeof envelope>[]) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(...events);
    MockWebSocket.last.caughtUp();
  });
  await settle();
}

async function deliver(...events: ReturnType<typeof envelope>[]) {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
}

const section = (label: string) =>
  chatRoot().querySelector(`section[aria-label="${label}"]`);
const titles = (label: string) =>
  [
    ...(section(label)?.querySelectorAll<HTMLElement>(".stelis-chat-bot-row") ??
      []),
  ]
    .sort((a, b) => Number(a.style.order) - Number(b.style.order))
    .map((each) => each.querySelector("strong")?.textContent);
const toggle = () =>
  section("Public channels")?.querySelector<HTMLButtonElement>(
    ".stelis-chat-section-toggle",
  ) ?? null;

async function closePublic() {
  if (toggle()?.getAttribute("aria-expanded") === "true") {
    await click(toggle());
  }
}

test("a server with no public channel lists its channels as before", async () => {
  await render(planning);

  expect(titles("Channels")).toEqual(["planning"]);
  expect(section("Public channels")).toBeNull();
});

test("public channels sit in a closed section of their own, opened latest message first", async () => {
  await render(
    planning,
    article(2, "older", "Older article"),
    article(3, "newer", "Newer article"),
    received(4, "newer", "n1", "first"),
    received(5, "older", "o1", "latest"),
  );
  await closePublic();

  expect(titles("Channels")).toEqual(["planning"]);
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(
    toggle()?.querySelector(".stelis-chat-section-count")?.textContent,
  ).toBe("2");
  expect(titles("Public channels")).toEqual([]);

  await click(toggle());
  expect(titles("Public channels")).toEqual(["Older article", "Newer article"]);

  await deliver(received(6, "newer", "n2", "now newest"));
  expect(titles("Public channels")).toEqual(["Newer article", "Older article"]);

  await click(toggle());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(titles("Public channels")).toEqual([]);
});

test("the closed section carries the unread mark of a channel inside", async () => {
  await render(planning, article(2, "news", "News"));
  await closePublic();
  expect(toggle()?.querySelector(".stelis-chat-row-unread")).toBeNull();

  await deliver(
    envelope(3, "stelis.ChannelMessageSent", {
      channelId: "news",
      authorId: "scout",
      messageId: "s1",
      content: "A new comment",
      mentions: [],
    }),
  );

  expect(toggle()?.querySelector(".stelis-chat-row-unread")?.textContent).toBe(
    "1",
  );
});

test("the public channel open in the chat keeps the section open", async () => {
  await render(planning, article(2, "news", "News"));
  await closePublic();
  await click(toggle());
  await click(
    [
      ...(section("Public channels")?.querySelectorAll(
        ".stelis-chat-bot-row",
      ) ?? []),
    ][0] ?? null,
  );

  await click(toggle());

  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(titles("Public channels")).toEqual(["News"]);
});

test("a message in a public channel with no bots asks for a mention to add one", async () => {
  await render(
    planning,
    article(2, "news", "News"),
    received(3, "news", "m1", "What do you think?"),
  );
  await closePublic();
  await click(toggle());
  await click(
    section("Public channels")?.querySelector(".stelis-chat-bot-row") ?? null,
  );

  expect(chatRoot().querySelector(".stelis-chat-unnotified")?.textContent).toBe(
    "Nobody was notified. Mention a bot to add it.",
  );
});

test("a channel's topic is at the top of its messages, closed until it is opened", async () => {
  const topic = "An article on the News page.\n\nHarbour bridge reopens";
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
  await render(
    planning,
    envelope(2, "stelis.ChannelOpened", {
      channelId: "news",
      name: "News",
      bots: [],
      public: true,
      topic,
    }),
    received(3, "news", "m1", "What do you think?"),
  );
  await closePublic();
  await click(toggle());
  await click(
    section("Public channels")?.querySelector(".stelis-chat-bot-row") ?? null,
  );

  const log = chatRoot().querySelector('[role="log"]')!;
  const note = log.querySelector('[role="note"][aria-label="Topic"]')!;
  expect(log.firstElementChild).toBe(note);
  expect(note.querySelector("p")?.textContent).toBe(topic);
  expect(note.querySelector("button")?.textContent).toBe("Show more");
  expect(note.querySelector("button")?.getAttribute("aria-expanded")).toBe(
    "false",
  );

  await click(note.querySelector("button"));

  expect(note.querySelector("button")?.textContent).toBe("Show less");
  expect(note.querySelector("button")?.getAttribute("aria-expanded")).toBe(
    "true",
  );

  await deliver(
    envelope(4, "stelis.ChannelTopicSet", {
      channelId: "news",
      topic: "The bridge closed again.",
    }),
  );

  expect(note.querySelector("p")?.textContent).toBe("The bridge closed again.");
});

test("a channel without a topic has no topic note", async () => {
  await render(planning, article(2, "news", "News"));
  await closePublic();
  await click(toggle());
  await click(
    section("Public channels")?.querySelector(".stelis-chat-bot-row") ?? null,
  );

  expect(chatRoot().querySelector('[role="log"]')).not.toBeNull();
  expect(chatRoot().querySelector('[aria-label="Topic"]')).toBeNull();
});
