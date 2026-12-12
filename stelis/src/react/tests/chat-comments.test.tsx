// @vitest-environment happy-dom
import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act, type ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Comments, StelisProvider } from "../index.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof vi.fn>;
let sent: string[];
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  sent = [];
  fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    if (request?.kind === "command") {
      sent.push(request.type);
      return done({ channelId: "recipe-42", messageId: "sent" });
    }
    return json({
      bots: [{ id: "scout", name: "Scout" }],
      plugins: [],
      queuedMessageIds: [],
    });
  });
  vi.stubGlobal("fetch", fetch);
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const opened = (position: number, channelId: string) =>
  envelope(position, "stelis.ChannelOpened", {
    channelId,
    name: channelId,
    bots: [],
    public: true,
  });

const received = (
  position: number,
  channelId: string,
  content: string,
  mentions: string[] = [],
) =>
  envelope(position, "stelis.ChannelMessageReceived", {
    channelId,
    messageId: `m-${position}`,
    content,
    mentions,
  });

const carbonara = [
  opened(1, "recipe-42"),
  opened(2, "recipe-7"),
  received(3, "recipe-42", "Too salty."),
  received(4, "recipe-7", "Needs more basil."),
  envelope(5, "stelis.ChannelJoined", {
    channelId: "recipe-42",
    bot: "scout",
    notify: "mentions",
  }),
  received(6, "recipe-42", "@scout how much pecorino?", ["scout"]),
  envelope(7, "stelis.ChannelMessageSent", {
    channelId: "recipe-42",
    authorId: "scout",
    messageId: "m-7",
    content: "80 g for four.",
    mentions: [],
  }),
];

async function renderComments(
  comments: ReactElement,
  events: ReturnType<typeof envelope>[],
) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">{comments}</StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(...events);
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

const render = (...events: ReturnType<typeof envelope>[]) =>
  renderComments(<Comments channelId="recipe-42" name="Carbonara" />, events);

async function comment(root: ParentNode, text: string) {
  await type(root.querySelector("textarea"), text);
  await submit(root.querySelector("form"));
}

test("lists the messages of its channel alone, each author's under their name once", async () => {
  const root = await render(...carbonara);

  expect(
    [...root.querySelectorAll(".stelis-chat-note")].map((note) => [
      note.querySelector(".stelis-chat-note-author")?.textContent,
      note.getAttribute("aria-label"),
    ]),
  ).toEqual([
    ["You", "You"],
    [undefined, "You"],
    ["Scout", "Scout"],
  ]);
  expect(root.querySelector('[role="log"]')?.textContent).toBe(
    "YouToo salty.Nobody was notified. Mention @Scout.@Scout how much pecorino?Scout80 g for four.",
  );
});

test("the first comment on a channel that is not open opens it as a public channel under the id and name given", async () => {
  const root = await render(opened(1, "recipe-7"));

  expect(root.querySelector('[role="log"]')?.textContent).toBe(
    "No comments yet.",
  );
  await comment(root, "Too salty.");

  expect(sent).toEqual(["stelis.CreateChannel", "stelis.SendChannelMessage"]);
  expect(payloads(fetch, "stelis.CreateChannel")).toEqual([
    { channelId: "recipe-42", name: "Carbonara", bots: [], public: true },
  ]);
  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    { channelId: "recipe-42", content: "Too salty." },
  ]);
});

test("the first comment opens the channel with the topic given, which the comments do not show", async () => {
  const about = (
    <Comments
      channelId="recipe-42"
      name="Carbonara"
      topic="A recipe on the Recipes page."
    />
  );
  const root = await renderComments(about, []);

  await comment(root, "Too salty.");

  expect(payloads(fetch, "stelis.CreateChannel")).toEqual([
    {
      channelId: "recipe-42",
      name: "Carbonara",
      bots: [],
      public: true,
      topic: "A recipe on the Recipes page.",
    },
  ]);

  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.ChannelOpened", {
        channelId: "recipe-42",
        name: "Carbonara",
        bots: [],
        public: true,
        topic: "A recipe on the Recipes page.",
      }),
      received(2, "recipe-42", "Too salty."),
    );
  });
  await settle();

  expect(root.querySelector('[role="log"]')?.textContent).toBe(
    "YouToo salty.Nobody was notified. Mention a bot to add it.",
  );
});

test("a topic that differs from an open channel's changes nothing", async () => {
  const about = (
    <Comments channelId="recipe-42" name="Carbonara" topic="A new text." />
  );
  const root = await renderComments(about, carbonara);

  await comment(root, "Thanks");

  expect(sent).toEqual(["stelis.SendChannelMessage"]);
});

test("a comment on an open channel is sent to it, replying to the comment Reply was pressed on", async () => {
  const root = await render(...carbonara);

  await click(root.querySelector('[aria-label="Scout"] [aria-label="Reply"]'));
  await comment(root, "Thanks");

  expect(sent).toEqual(["stelis.SendChannelMessage"]);
  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    { channelId: "recipe-42", content: "Thanks", replyTo: "m-7" },
  ]);
});

test("mentions offer every bot before the channel is open", async () => {
  const root = await render();

  await type(root.querySelector("textarea"), "@");
  await act(async () => root.querySelector("textarea")?.focus());

  expect(
    [...root.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent,
    ),
  ).toEqual(["Scout"]);
});
