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
  press,
  settle,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

const SCOUT = "01a265f6-6ced-7dd5-86e2-90b6a531afad";
const HUNTER = "01a265f6-7f00-7a11-9b2c-3d4e5f607182";
const QUILL = "01a265f6-8a11-7b22-8c33-4d5e6f708192";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof server>;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  fetch = server();
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

function server() {
  const stub = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListBots":
        return json({
          bots: [
            { id: SCOUT, name: "Scout" },
            { id: HUNTER, name: "Hunter" },
            { id: QUILL, name: "Quill" },
            { id: "researcher", name: "researcher" },
          ],
        });
      case "stelis.SendChannelMessage":
        return done({ channelId: request.payload.channelId, messageId: "m" });
    }
    return json({ templates: [], plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", stub);
  return stub;
}

const opened = (
  position: number,
  channelId: string,
  bots: string[],
  options: { public?: true } = {},
) =>
  envelope(position, "stelis.ChannelOpened", {
    channelId,
    name: channelId,
    bots: bots.map((bot) => ({ bot, notify: "mentions" })),
    ...options,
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

async function openChannel(name: string) {
  const toggle = chatRoot().querySelector<HTMLButtonElement>(
    'section[aria-label="Public channels"] .stelis-chat-section-toggle',
  );
  if (toggle?.getAttribute("aria-expanded") === "false") {
    await click(toggle);
  }
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-bot-row")].find(
      (row) => row.querySelector("strong")?.textContent === name,
    ) ?? null,
  );
}

const textarea = () =>
  chatRoot().querySelector<HTMLTextAreaElement>(
    ".stelis-chat-compose textarea",
  )!;

async function write(value: string) {
  await act(async () => textarea().focus());
  await type(textarea(), value);
}

const listed = () =>
  [
    ...chatRoot().querySelectorAll(
      '[role="listbox"][aria-label="Bots to mention"] [role="option"]',
    ),
  ].map((option) => option.textContent);

const sent = () =>
  payloads(fetch, "stelis.SendChannelMessage").map(({ content }) => content);

test("typing @ and part of a name lists the bot, and Enter puts its name in the composer and its id in the message", async () => {
  await render(opened(1, "planning", [SCOUT, HUNTER]));
  await openChannel("planning");

  await write("Ask @sc");
  expect(listed()).toEqual(["Scout"]);

  await press(textarea(), "Enter");
  expect(textarea().value).toBe("Ask @Scout ");
  expect(listed()).toEqual([]);

  await write("Ask @Scout about the release");
  await press(textarea(), "Enter");
  expect(sent()).toEqual([`Ask @${SCOUT} about the release`]);
});

test("in a private channel the list has the channel's bots only", async () => {
  await render(opened(1, "planning", [SCOUT, HUNTER]));
  await openChannel("planning");

  await write("@");

  expect(listed()).toEqual(["Scout", "Hunter"]);
});

test("in a public channel the list has the channel's bots first, then every other bot", async () => {
  await render(opened(1, "news", [HUNTER], { public: true }));
  await openChannel("news");

  await write("@");

  expect(listed()).toEqual(["Hunter", "Scout", "Quill", "researcher"]);
});

test("in a public channel with no bots, a bot picked from the list is mentioned by its id", async () => {
  await render(opened(1, "news", [], { public: true }));
  await openChannel("news");

  await write("@sc");
  expect(listed()).toEqual(["Scout"]);
  await press(textarea(), "Enter");
  await press(textarea(), "Enter");

  expect(sent()).toEqual([`@${SCOUT}`]);
});

test("arrow keys move through the list, and a click picks a bot", async () => {
  await render(opened(1, "planning", [SCOUT, HUNTER, QUILL]));
  await openChannel("planning");
  await write("@");

  await press(textarea(), "ArrowDown");
  await press(textarea(), "ArrowDown");
  await press(textarea(), "ArrowUp");
  expect(
    chatRoot().querySelector('[role="option"][aria-selected="true"]')
      ?.textContent,
  ).toBe("Hunter");
  await press(textarea(), "Enter");
  expect(textarea().value).toBe("@Hunter ");

  await write("@Hunter and @q");
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (option) => option.textContent === "Quill",
    ) ?? null,
  );
  expect(textarea().value).toBe("@Hunter and @Quill ");
});

test("Escape closes the list and leaves the @", async () => {
  await render(opened(1, "planning", [SCOUT, HUNTER]));
  await openChannel("planning");
  await write("Hi @");

  await press(textarea(), "Escape");

  expect(listed()).toEqual([]);
  expect(textarea().value).toBe("Hi @");
});

test("a direct message has no list", async () => {
  await render(
    envelope(1, "stelis.ChannelOpened", {
      channelId: "scout-dm",
      name: "Scout",
      bots: [{ bot: SCOUT, notify: "all" }],
      direct: true,
    }),
  );
  await openChannel("Scout");

  await write("@");

  expect(listed()).toEqual([]);
});

test("messages of the user and of bots draw a mention as the bot's name", async () => {
  await render(
    opened(1, "planning", [SCOUT, HUNTER]),
    envelope(2, "stelis.ChannelMessageReceived", {
      channelId: "planning",
      messageId: "m1",
      content: `@${SCOUT} what do you think?`,
      mentions: [SCOUT],
    }),
    envelope(3, "stelis.ChannelMessageSent", {
      channelId: "planning",
      authorId: SCOUT,
      messageId: "m2",
      content: `Ask @${HUNTER}.`,
      mentions: [HUNTER],
    }),
  );
  await openChannel("planning");

  expect(
    [
      ...chatRoot().querySelectorAll(
        ".stelis-chat-note-bubble, .stelis-chat-note-text",
      ),
    ].map((message) => message.textContent),
  ).toEqual(["@Scout what do you think?", "Ask @Hunter."]);
});

test("the hint under a message that notified nobody names the bots, and a click on a name mentions it", async () => {
  await render(
    opened(1, "planning", [SCOUT, HUNTER]),
    envelope(2, "stelis.ChannelMessageReceived", {
      channelId: "planning",
      messageId: "m1",
      content: "Is it remote?",
      mentions: [],
    }),
  );
  await openChannel("planning");
  await write("Look at this");

  const hint = chatRoot().querySelector(".stelis-chat-unnotified")!;
  expect(hint.textContent).toBe(
    "Nobody was notified. Mention @Scout or @Hunter.",
  );
  await click(
    [...hint.querySelectorAll("button")].find(
      (button) => button.textContent === "@Hunter",
    ) ?? null,
  );
  expect(textarea().value).toBe("Look at this @Hunter ");

  await press(textarea(), "Enter");
  expect(sent()).toEqual([`Look at this @${HUNTER}`]);
});

test("a bot with a readable id is mentioned by its id typed by hand", async () => {
  await render(opened(1, "searches", ["researcher"]));
  await openChannel("searches");

  await write("@researcher look again");
  await press(textarea(), "Enter");

  expect(sent()).toEqual(["@researcher look again"]);
});
