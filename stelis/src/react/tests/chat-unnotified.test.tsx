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
        bots: [
          { id: "job-researcher", name: "job-researcher" },
          { id: "cv-tailor", name: "cv-tailor" },
          { id: "researcher", name: "researcher" },
        ],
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

const received = (
  position: number,
  channelId: string,
  messageId: string,
  content: string,
  mentions: string[] = [],
) =>
  envelope(position, "stelis.ChannelMessageReceived", {
    channelId,
    messageId,
    content,
    mentions,
  });

async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.ChannelOpened", {
        channelId: "jobs",
        name: "Jobs",
        bots: [
          { bot: "job-researcher", notify: "mentions" },
          { bot: "cv-tailor", notify: "mentions" },
        ],
      }),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "searches",
        name: "Searches",
        bots: [{ bot: "researcher", notify: "all" }],
      }),
      received(3, "jobs", "plain", "Is it remote?"),
      received(4, "jobs", "mentioned", "@cv-tailor shorten it", ["cv-tailor"]),
      received(5, "searches", "searched", "Add Berlin."),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
}

const channelRow = (title: string) =>
  [
    ...(chatRoot()
      .querySelector('section[aria-label="Channels"]')
      ?.querySelectorAll(".stelis-chat-bot-row") ?? []),
  ].find((each) => each.querySelector("strong")?.textContent === title) ?? null;

const messages = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-message.user")].map(
    (message) => [
      message.querySelector(".stelis-chat-bubble")?.textContent,
      message.querySelector(".stelis-chat-unnotified")?.textContent,
    ],
  );

test("a message that mentions no bot in a channel of mentions bots shows that nobody was notified, with the channel's bots", async () => {
  await render();
  await click(channelRow("Jobs"));

  expect(messages()).toEqual([
    [
      "Is it remote?",
      "Nobody was notified. Mention @job-researcher or @cv-tailor.",
    ],
    ["@cv-tailor shorten it", undefined],
  ]);
});

test("a message in a channel with a bot that hears every message shows no notice", async () => {
  await render();
  await click(channelRow("Searches"));

  expect(messages()).toEqual([["Add Berlin.", undefined]]);
});
