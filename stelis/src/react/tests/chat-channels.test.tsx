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
  localStorage.setItem("stelis.chat.showSystemMessages", "true");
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

test("hides the app's system messages until the Chat settings show them", async () => {
  localStorage.clear();
  server();
  await render();
  await click(row("Channels", "Issues"));
  expect(chatRoot().querySelector('[role="log"]')?.textContent).not.toContain(
    "Issue #1",
  );

  await click(
    chatRoot().querySelector(
      '.stelis-chat-navigation [aria-label^="Settings"]',
    ),
  );
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-settings-section")].find(
      (each) => each.textContent === "Chat",
    ) ?? null,
  );
  const show = chatRoot().querySelector(
    '.stelis-chat-preference [role="checkbox"]',
  );
  expect(show?.getAttribute("aria-checked")).toBe("false");
  await click(
    chatRoot().querySelector('.stelis-chat-preference input[type="checkbox"]'),
  );
  expect(show?.getAttribute("aria-checked")).toBe("true");

  await click(
    chatRoot().querySelector('.stelis-chat-navigation [aria-label="Chat"]'),
  );
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Issue #1",
  );
});

test("a message sent in a channel goes to the channel, and one in a direct message to its bot", async () => {
  const fetch = server();
  await render();

  await click(row("Channels", "Issues"));
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Issues");
  expect(
    [
      ...header()!.querySelectorAll(
        '[aria-label="Bots in this channel"] .stelis-chat-channel-bot',
      ),
    ].map((each) => each.getAttribute("aria-label")?.split(",")[0]),
  ).toEqual(["project-manager", "issue-router"]);
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Issue #1",
  );
  await send("Plan the release");

  await click(row("Direct messages", "issue-router"));
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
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
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Issues");

  await click(chatRoot().querySelector('button[aria-label="Close settings"]'));
  expect(chatRoot().querySelector(".stelis-chat-side")).toBeNull();
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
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
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("issue-router");

  await click(row("Channels", "Issues"));
  await mounted!.unmount();
  await render();
  expect(row("Channels", "Issues")?.getAttribute("aria-current")).toBe("true");
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Issues");
});

async function deliver(...events: ReturnType<typeof envelope>[]) {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
}

const botMessage = (
  position: number,
  message: { authorId: string; messageId: string; content: string },
  runId?: string,
) => ({
  ...envelope(position, "stelis.ChannelMessageSent", {
    channelId: "issues",
    mentions: [],
    ...message,
  }),
  ...(runId === undefined ? {} : { runId }),
});

const toolCall = (
  position: number,
  bot: string,
  callId: string,
  runId: string,
) => ({
  ...envelope(position, "stelis.ChannelToolStarted", {
    channelId: "issues",
    bot,
    callId,
    tool: callId,
    summary: callId,
  }),
  runId,
});

const notes = () => [
  ...chatRoot().querySelectorAll('[role="log"] article.stelis-chat-note'),
];

const faceOf = (note: Element) =>
  note.querySelector(".stelis-chat-note-face svg path")?.outerHTML;

const headerAvatar = (title: string) =>
  [
    ...header()!.querySelectorAll(
      '[aria-label="Bots in this channel"] .stelis-chat-channel-bot',
    ),
  ]
    .find((bot) => bot.getAttribute("aria-label")?.split(",")[0] === title)
    ?.querySelector(".stelis-chat-avatar svg path")?.outerHTML;

const authorsOnNotes = () =>
  notes().map((note) => [
    note.querySelector(".stelis-chat-note-author")?.textContent,
    [...note.querySelectorAll("p")].map((text) => text.textContent).join(),
  ]);

test("shows each bot's name and face on its own message in a channel", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));
  await deliver(
    botMessage(5, {
      authorId: "project-manager",
      messageId: "pm-1",
      content: "Planned",
    }),
    botMessage(6, {
      authorId: "issue-router",
      messageId: "router-1",
      content: "Routed",
    }),
  );

  expect(authorsOnNotes()).toEqual([
    ["project-manager", "Planned"],
    ["issue-router", "Routed"],
  ]);
  expect(notes().map((note) => note.getAttribute("aria-label"))).toEqual([
    "project-manager",
    "issue-router",
  ]);
  expect(notes().map(faceOf)).toEqual([
    headerAvatar("project-manager"),
    headerAvatar("issue-router"),
  ]);
  expect(headerAvatar("project-manager")).toBeTruthy();
});

test("a bot's messages in a row carry its name on the first and its face on the last", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));
  await deliver(
    botMessage(5, {
      authorId: "issue-router",
      messageId: "router-1",
      content: "Routing",
    }),
    botMessage(6, {
      authorId: "issue-router",
      messageId: "router-2",
      content: "Routed",
    }),
  );

  expect(authorsOnNotes()).toEqual([
    ["issue-router", "Routing"],
    [undefined, "Routed"],
  ]);
  expect(notes().map((note) => faceOf(note) !== undefined)).toEqual([
    false,
    true,
  ]);
});

test("two bots working in a channel at the same time each answer in their own message, which lists the tools its session used", async () => {
  server();
  await render();
  await click(row("Channels", "Issues"));
  await deliver(
    toolCall(5, "project-manager", "ListIssues", "pm-run"),
    toolCall(6, "issue-router", "GetIssue", "router-run"),
    toolCall(7, "project-manager", "CreateIssue", "pm-run"),
    botMessage(
      8,
      { authorId: "issue-router", messageId: "router-1", content: "Routed" },
      "router-run",
    ),
    botMessage(
      9,
      { authorId: "project-manager", messageId: "pm-1", content: "Planned" },
      "pm-run",
    ),
  );

  expect(
    chatRoot().querySelectorAll('[role="log"] [data-slot="trace-line"]'),
  ).toHaveLength(0);
  const tools = async (note: Element) => {
    await click(note.querySelector('[aria-label="Message options"]'));
    await click(
      [...chatRoot().querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === "Used tools",
      ) ?? null,
    );
    return [
      ...note.querySelectorAll(
        '[aria-label="Used tools"] li > span:last-child',
      ),
    ].map((line) => line.textContent);
  };
  const [routed, planned] = notes();
  expect(authorsOnNotes()).toEqual([
    ["issue-router", "Routed"],
    ["project-manager", "Planned"],
  ]);
  expect(faceOf(routed!)).toBe(headerAvatar("issue-router"));
  expect(faceOf(planned!)).toBe(headerAvatar("project-manager"));
  expect(await tools(routed!)).toEqual(["GetIssue"]);
  expect(await tools(planned!)).toEqual(["ListIssues", "CreateIssue"]);
});
