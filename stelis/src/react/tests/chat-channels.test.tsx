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
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const router = {
  id: "issue-router",
  name: "issue-router",
  template: "claude",
  config: {},
  prompt: "Route the issue",
  version: 1,
};

function server() {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListBots":
        return json({
          bots: [{ id: "project-manager", name: "project-manager" }, router],
        });
      case "stelis.ListDynamicBotTemplates":
        return json({
          templates: [
            {
              name: "claude",
              prompt: "",
              configurable: { type: "object", properties: {} },
            },
          ],
        });
      case "stelis.PreviewDynamicBot":
        return json({ newSession: "claude" });
      case "stelis.SendChannelMessage":
        return done({ channelId: request.payload.channelId, messageId: "m" });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", router),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "issues",
        name: "Issues",
        bots: [
          { bot: "project-manager", notify: "all" },
          { bot: "issue-router", notify: "mentions" },
        ],
      }),
      envelope(3, "stelis.ChannelOpened", {
        channelId: "router-dm",
        name: "issue-router",
        bots: [{ bot: "issue-router", notify: "all" }],
        direct: true,
      }),
      envelope(4, "stelis.ChannelSystemMessagePosted", {
        channelId: "issues",
        messageId: "issue-1",
        content: "Issue #1",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
}

const rows = (section: string) => [
  ...(chatRoot()
    .querySelector(`section[aria-label="${section}"]`)
    ?.querySelectorAll(".stelis-chat-bot-row") ?? []),
];
const row = (section: string, title: string) =>
  rows(section).find(
    (each) => each.querySelector("strong")?.textContent === title,
  ) ?? null;
const header = () => chatRoot().querySelector(".stelis-chat-toolbar");
const composer = () => chatRoot().querySelector(".stelis-chat-compose");

async function send(content: string) {
  await type(composer()!.querySelector("textarea"), content);
  await submit(composer());
}

test("lists the channels with their bots and unread count apart from each bot's direct message", async () => {
  server();
  await render();
  await click(row("Direct messages", "issue-router"));
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(5, "stelis.ChannelSystemMessagePosted", {
        channelId: "issues",
        messageId: "issue-2",
        content: "Issue #2",
        mentions: [],
      }),
    );
  });
  await settle();

  expect(
    rows("Channels").map((each) => [
      each.querySelector("strong")?.textContent,
      each.querySelector(".stelis-chat-preview")?.textContent,
      each.querySelector(".stelis-chat-row-unread")?.textContent,
    ]),
  ).toEqual([["Issues", "project-manager, issue-router", "1"]]);
  expect(
    rows("Direct messages").map(
      (each) => each.querySelector("strong")?.textContent,
    ),
  ).toEqual(["project-manager", "issue-router"]);
});

test("a message sent in a channel goes to the channel, and one in a direct message to its bot", async () => {
  const fetch = server();
  await render();

  await click(row("Channels", "Issues"));
  expect(
    header()?.querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Issues");
  expect(
    [
      ...header()!.querySelectorAll(
        '[aria-label="Bots in this channel"] .stelis-chat-channel-bot',
      ),
    ].map((each) => each.textContent),
  ).toEqual(["project-manager", "issue-router"]);
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Issue #1",
  );
  await send("Plan the release");

  await click(row("Direct messages", "issue-router"));
  expect(
    header()?.querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("issue-router");
  await send("Route this");

  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    { channelId: "issues", content: "Plan the release" },
    { bot: "issue-router", channelId: "router-dm", content: "Route this" },
  ]);
});

test("opens a subscribed bot's settings from the channel header and returns to the channel", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));

  await click(
    header()!.querySelector('button[aria-label="issue-router, Settings"]'),
  );
  expect(
    chatRoot().querySelector('form[aria-label="Settings"]'),
  ).not.toBeNull();
  expect(
    [...chatRoot().querySelectorAll("label")].some(
      (label) => label.textContent === "Profile prompt",
    ),
  ).toBe(true);

  await click(
    [...chatRoot().querySelectorAll("button")].find(
      (button) => button.textContent === "Cancel",
    ) ?? null,
  );
  expect(
    header()?.querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Issues");
});

test("keeps the open channel or direct message across reloads", async () => {
  server();
  await render();
  await click(row("Direct messages", "issue-router"));
  await mounted!.unmount();
  await render();
  expect(
    row("Direct messages", "issue-router")?.getAttribute("aria-current"),
  ).toBe("true");
  expect(
    header()?.querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("issue-router");

  await click(row("Channels", "Issues"));
  await mounted!.unmount();
  await render();
  expect(row("Channels", "Issues")?.getAttribute("aria-current")).toBe("true");
  expect(
    header()?.querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Issues");
});

async function botMessages(
  ...messages: { authorId: string; messageId: string; content: string }[]
) {
  await act(async () => {
    MockWebSocket.last.deliver(
      ...messages.map((message, index) =>
        envelope(5 + index, "stelis.ChannelMessageSent", {
          channelId: "issues",
          mentions: [],
          ...message,
        }),
      ),
    );
  });
  await settle();
}

const authorsOnMessages = () =>
  [...chatRoot().querySelectorAll('[role="log"] .stelis-chat-message.bot')].map(
    (message) => [
      message.querySelector(".stelis-chat-author strong")?.textContent,
      message.querySelector(".stelis-chat-author .stelis-chat-avatar")
        ?.textContent,
      message.querySelector(".stelis-chat-text")?.textContent,
    ],
  );

test("shows each bot's name and avatar on its own messages in a channel", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));
  await botMessages(
    { authorId: "project-manager", messageId: "pm-1", content: "Planned" },
    { authorId: "issue-router", messageId: "router-1", content: "Routed" },
  );

  expect(authorsOnMessages()).toEqual([
    ["project-manager", "PM", "Planned"],
    ["issue-router", "IR", "Routed"],
  ]);
  const [manager, router] = [
    ...chatRoot().querySelectorAll(
      '[role="log"] .stelis-chat-author .stelis-chat-avatar',
    ),
  ].map((avatar) => avatar.getAttribute("style"));
  expect(manager).toContain("background-color");
  expect(manager).not.toBe(router);
});

test("shows a bot's avatar once on messages that follow each other from it", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));
  await botMessages(
    { authorId: "issue-router", messageId: "router-1", content: "Routing" },
    { authorId: "issue-router", messageId: "router-2", content: "Routed" },
  );

  expect(authorsOnMessages()).toEqual([
    ["issue-router", "IR", "Routing"],
    [undefined, undefined, "Routed"],
  ]);
  expect(
    chatRoot().querySelectorAll('[role="log"] .stelis-chat-avatar'),
  ).toHaveLength(1);
});
