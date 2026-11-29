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
import { toolLine, toolSummary, toolTraces } from "./chat-tool-trace.js";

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
      return Response.json(
        type === "stelis.ListBots"
          ? { bots: [bot] }
          : type === "stelis.ListDynamicBotTemplates"
            ? { templates: [] }
            : { status: "idle", queuedMessageIds: [] },
      );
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

const reply = (seq: number) =>
  envelope(seq, "stelis.ChannelMessageSent", {
    channelId: "book",
    authorId: bot.id,
    messageId: "reply",
    content: "Soup saved",
    mentions: [],
  });

test("the tools of a turn are one open trace while one runs, and it closes on a failure summary when the turn ends", async () => {
  await openChat(
    tool(5, "toolu_1", "Read: recipes.md"),
    finished(6, "toolu_1", { output: "# Recipes" }),
    tool(7, "toolu_2", "Bash: npm test"),
    finished(8, "toolu_2", { error: "Exit code 1" }),
    tool(9, "toolu_3", "Write: soup.md"),
  );
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Running 3 tools",
      status: "running",
      open: true,
      lines: [
        { title: "Ran Read: recipes.md", status: undefined },
        { title: "Failed to run Bash: npm test", status: "error" },
        { title: "Running Write: soup.md", status: "running" },
      ],
    },
  ]);
  expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Write: soup.md",
  );
  await click(toolLine(chatRoot(), 0).trigger);
  await click(toolLine(chatRoot(), 1).trigger);
  expect([0, 1, 2].map((line) => toolLine(chatRoot(), line).output)).toEqual([
    "# Recipes",
    "Exit code 1",
    undefined,
  ]);

  await deliver(
    reply(10),
    envelope(11, "stelis.RunSucceeded", { runId: "cook", data: {} }),
  );
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Ran 3 tools",
      status: "error",
      open: false,
      lines: [
        { title: "Ran Read: recipes.md", status: undefined },
        { title: "Failed to run Bash: npm test", status: "error" },
        { title: "Ran Write: soup.md", status: undefined },
      ],
    },
  ]);
  expect(chatRoot().querySelector(".stelis-chat-typing")).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Soup saved",
  );
  expect(
    [
      ...chatRoot().querySelectorAll(
        '[role="log"] :is(.stelis-chat-bubble, .stelis-chat-text)',
      ),
    ].map((message) => message.textContent),
  ).toEqual(["Add soup", "Soup saved"]);

  await click(toolSummary(chatRoot()));
  expect(toolTraces(chatRoot())[0]?.open).toBe(true);
});

test("the trace stays open between the tools of a running turn until the reader closes it, and reads as ran once the turn ends", async () => {
  await openChat(
    tool(5, "toolu_1", "Read: recipes.md"),
    finished(6, "toolu_1", { output: "# Recipes" }),
  );
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Running 1 tool",
      status: "running",
      open: true,
      lines: [{ title: "Ran Read: recipes.md", status: undefined }],
    },
  ]);
  await click(toolSummary(chatRoot()));
  expect(toolTraces(chatRoot())[0]?.open).toBe(false);

  await deliver(tool(7, "toolu_2", "Write: soup.md"));
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Running 2 tools",
      status: "running",
      open: false,
      lines: [
        { title: "Ran Read: recipes.md", status: undefined },
        { title: "Running Write: soup.md", status: "running" },
      ],
    },
  ]);

  await deliver(
    finished(8, "toolu_2"),
    reply(9),
    envelope(10, "stelis.RunSucceeded", { runId: "cook", data: {} }),
  );
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Ran 2 tools",
      status: undefined,
      open: false,
      lines: [
        { title: "Ran Read: recipes.md", status: undefined },
        { title: "Ran Write: soup.md", status: undefined },
      ],
    },
  ]);
});

test("a running turn with a tool call and no message yet shows the tool call in a bubble with the bot's avatar", async () => {
  await openChat({ ...tool(5, "toolu_1", "Read: recipes.md"), runId: "cook" });

  const bubbles = [
    ...chatRoot().querySelectorAll('[role="log"] .stelis-chat-turn'),
  ];
  expect(bubbles).toHaveLength(1);
  const [bubble] = bubbles;
  expect(bubble!.getAttribute("aria-label")).toBe("Chef");
  const avatar = (root: ParentNode) =>
    root.querySelector(".stelis-chat-avatar img")?.getAttribute("src");
  expect(avatar(bubble!.querySelector(".stelis-chat-author")!)).toBeTruthy();
  expect(avatar(bubble!.querySelector(".stelis-chat-author")!)).toBe(
    avatar(chatRoot().querySelector(".stelis-chat-toolbar")!),
  );
  expect(bubble!.querySelectorAll(".stelis-chat-tools")).toHaveLength(1);
  expect(toolTraces(chatRoot())).toEqual([
    {
      title: "Running 1 tool",
      status: "running",
      open: true,
      lines: [{ title: "Running Read: recipes.md", status: "running" }],
    },
  ]);
  expect(bubble!.querySelector(".stelis-chat-message")).toBeNull();
});
