// @vitest-environment happy-dom

import { chatRoot, create, dispatchChat } from "./chat-test-root.js";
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
import { Chat, StelisProvider, type ChatShown } from "../index.js";
import { done, json, systemRequest } from "./system-fetch.js";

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

const saved = {
  id: "bot-saved",
  name: "Saved",
  template: "plain",
  version: 1,
  config: { instructions: "Help" },
  prompt: "Help",
};

function server() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const request = systemRequest(url, init);
      switch (request?.type) {
        case "stelis.ListBotTemplates":
          return json({
            templates: [
              {
                name: "plain",
                prompt: "Help",
                configurable: {
                  type: "object",
                  properties: {
                    instructions: { type: "string", default: "Help" },
                  },
                },
              },
            ],
          });
        case "stelis.ListBots":
          return json({ bots: [saved] });
      }
      return request?.kind === "command" ? done() : json({});
    }),
  );
}

async function render(onShow: (shown: ChatShown) => void) {
  server();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat launcher="page" onShow={onShow} />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.BotCreated", saved),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "direct-saved",
        name: "bot-saved",
        bots: [{ bot: "bot-saved", notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelOpened", {
        channelId: "team",
        name: "Team",
        bots: [{ bot: "bot-saved", notify: "all" }],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
}

const row = (name: string) =>
  [...chatRoot().querySelectorAll(".stelis-chat-bot-row")].find((node) =>
    node.querySelector("strong")?.textContent?.startsWith(name),
  ) ?? null;
const button = (label: string) =>
  chatRoot().querySelector(`button[aria-label="${label}"]`);

test("the page chat fills the element it is mounted in", async () => {
  await render(() => {});
  expect(
    mounted!.container.contains(document.querySelector("stelis-chat")),
  ).toBe(true);
});

test("the page chat lists the server's bots and offers to make one", async () => {
  await render(() => {});
  expect(row("Saved")).not.toBeNull();
  await create("New bot");
  await settle();
  expect(chatRoot().querySelector('form[aria-label="New bot"]')).not.toBeNull();
});

test("a bot's gear opens the one form that makes and edits bots, with what the bot has now", async () => {
  await render(() => {});
  await click(row("Saved"));
  await click(
    chatRoot().querySelector(
      '.stelis-chat-toolbar button[aria-label="Settings"]',
    ),
  );
  await settle();
  const side = chatRoot().querySelector(".stelis-chat-side");
  const form = side?.querySelector('form[aria-label="Settings"]');
  expect(form?.classList.contains("stelis-chat-create")).toBe(true);
  expect(form?.querySelector<HTMLInputElement>("input")?.value).toBe("Saved");
  expect(chatRoot().querySelector(".stelis-chat-bot-settings")).toBeNull();
});

test("onShow says once what the chat shows each time it shows something else", async () => {
  const onShow = vi.fn();
  await render(onShow);
  expect(onShow.mock.calls).toEqual([[{ screen: "chat", channelId: "team" }]]);

  const picked = async (target: Element | null, shown: ChatShown) => {
    onShow.mockClear();
    await click(target);
    await settle();
    expect(onShow.mock.calls).toEqual([[shown]]);
  };
  await picked(row("Saved"), {
    screen: "chat",
    bot: "bot-saved",
    channelId: "direct-saved",
  });
  await picked(
    chatRoot().querySelector(
      '.stelis-chat-toolbar button[aria-label="Settings"]',
    ),
    { screen: "chat", settings: "bot-saved" },
  );
  await picked(row("Team"), { screen: "chat", channelId: "team" });

  onShow.mockClear();
  await create("New bot");
  await settle();
  expect(onShow.mock.calls).toEqual([[{ screen: "chat", form: "new-bot" }]]);

  await picked(button("Workflows"), { screen: "workflows" });
  await picked(button("Chat"), { screen: "chat", form: "new-bot" });
});

test("onShow is not called when ShowChat asks for the conversation already shown", async () => {
  const onShow = vi.fn();
  await render(onShow);
  await click(row("Team"));
  await settle();
  onShow.mockClear();

  await dispatchChat("stelis.ShowChat", { screen: "chat", channel: "team" });
  await settle();
  expect(onShow).not.toHaveBeenCalled();
});
