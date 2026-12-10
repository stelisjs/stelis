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
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { Chat, StelisProvider } from "../index.js";
import { systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
const bot = {
  id: "chef",
  name: "Chef",
  template: "claude",
  config: {},
  version: 1,
};
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const type = systemRequest(url)?.type;
      if (type === "stelis.ListBots") {
        return Response.json({ bots: [bot] });
      }
      if (type === "stelis.ListDynamicBotTemplates") {
        return Response.json({ templates: [] });
      }
      return Response.json({ status: "idle", queuedMessageIds: [] });
    }),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const tool = (seq: number, callId: string, summary: string) =>
  envelope(seq, "stelis.ChannelToolStarted", {
    channelId: "book",
    bot: bot.id,
    callId,
    tool: summary.split(":")[0],
    summary,
  });
const finished = (
  seq: number,
  callId: string,
  result: { output?: string; error?: string } = {},
) =>
  envelope(seq, "stelis.ChannelToolFinished", {
    channelId: "book",
    bot: bot.id,
    callId,
    ...result,
  });

async function openChat(...events: ReturnType<typeof envelope>[]) {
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
        messageId: "request",
        content: "Add soup",
        mentions: [],
      }),
      envelope(4, "stelis.RunStarted", {
        runId: "cook",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
      ...events,
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
}

async function deliver(...events: ReturnType<typeof envelope>[]) {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
}

const inCook = (event: ReturnType<typeof envelope>) => ({
  ...event,
  runId: "cook",
});

const reply = (seq: number) =>
  inCook(
    envelope(seq, "stelis.ChannelMessageSent", {
      channelId: "book",
      authorId: bot.id,
      messageId: "reply",
      content: "Soup saved",
      mentions: [],
    }),
  );

const log = () => chatRoot().querySelector('[role="log"]')!;

const usedTools = () =>
  [...chatRoot().querySelectorAll('[aria-label="Used tools"] li')].map(
    (line) => [
      line.querySelector('[role="img"]')?.getAttribute("aria-label"),
      line.textContent,
    ],
  );

async function openUsedTools() {
  await click(log().querySelector('[aria-label="Message options"]'));
  await click(
    [...chatRoot().querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Used tools",
    ) ?? null,
  );
}

test("a bot's tool calls stay out of the conversation while the preview names the running one, and Used tools in its reply's options lists each with how it ended", async () => {
  await openChat(
    inCook(tool(5, "toolu_1", "Read: recipes.md")),
    inCook(finished(6, "toolu_1", { output: "# Recipes" })),
    inCook(tool(7, "toolu_2", "Bash: npm test")),
    inCook(finished(8, "toolu_2", { error: "Exit code 1" })),
    inCook(tool(9, "toolu_3", "Write: soup.md")),
  );
  expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Write: soup.md",
  );
  expect(
    [...log().querySelectorAll(".stelis-chat-note")].map(
      (note) => note.textContent,
    ),
  ).toEqual(["Add soup"]);
  expect(log().querySelector(".stelis-chat-status-line")?.textContent).toBe(
    "Chef: session in progress…",
  );

  await deliver(
    inCook(finished(10, "toolu_3")),
    reply(11),
    envelope(12, "stelis.RunSucceeded", { runId: "cook", data: {} }),
  );
  expect(log().querySelector(".stelis-chat-status-line")).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Soup saved",
  );
  expect(log().querySelector("article")?.getAttribute("aria-label")).toBe(
    "Chef",
  );
  expect(usedTools()).toEqual([]);

  await openUsedTools();
  expect(usedTools()).toEqual([
    ["done", "Read: recipes.md"],
    ["failed", "Bash: npm test"],
    ["done", "Write: soup.md"],
  ]);
});

test("a running turn with a tool call and no message yet shows only the line that the bot works", async () => {
  await openChat(inCook(tool(5, "toolu_1", "Read: recipes.md")));

  expect(log().querySelectorAll("article")).toHaveLength(0);
  expect(log().querySelector(".stelis-chat-status-line")?.textContent).toBe(
    "Chef: session in progress…",
  );
});
