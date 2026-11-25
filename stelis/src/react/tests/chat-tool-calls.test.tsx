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

const tools = () =>
  [...chatRoot().querySelectorAll('[role="log"] .stelis-chat-tool')].map(
    (tool) => ({
      status: tool.className.replace("stelis-chat-tool ", ""),
      text: tool.querySelector("summary")?.textContent,
      output: tool.querySelector("section:last-child pre")?.textContent,
    }),
  );

test("tool calls from the session stay in the chat once finished, and end with the session", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", bot),
      envelope(2, "stelis.ChatOpened", { chatId: "book", bot: bot.id }),
      envelope(3, "stelis.ChatMessageReceived", {
        chatId: "book",
        messageId: "request",
        content: "Add soup",
      }),
      envelope(4, "stelis.RunStarted", {
        runId: "cook",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { chatId: "book" },
      }),
      envelope(5, "stelis.ChatToolStarted", {
        chatId: "book",
        bot: bot.id,
        callId: "toolu_1",
        tool: "Read",
        summary: "Read: recipes.md",
        input: { file_path: "recipes.md" },
      }),
      envelope(6, "stelis.ChatToolFinished", {
        chatId: "book",
        bot: bot.id,
        callId: "toolu_1",
        output: "# Recipes",
      }),
      envelope(7, "stelis.ChatToolStarted", {
        chatId: "book",
        bot: bot.id,
        callId: "toolu_2",
        tool: "Bash",
        summary: "Bash: npm test",
      }),
      envelope(8, "stelis.ChatToolFinished", {
        chatId: "book",
        bot: bot.id,
        callId: "toolu_2",
        error: "Exit code 1",
      }),
      envelope(9, "stelis.ChatToolStarted", {
        chatId: "book",
        bot: bot.id,
        callId: "toolu_3",
        tool: "Write",
        summary: "Write: soup.md",
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(tools()).toEqual([
    { status: "done", text: "Read: recipes.md", output: "# Recipes" },
    { status: "failed", text: "Bash: npm test", output: "Exit code 1" },
    { status: "running", text: "Write: soup.md", output: undefined },
  ]);
  expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(
    "Write: soup.md",
  );

  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(10, "stelis.ChatMessageSent", {
        chatId: "book",
        messageId: "reply",
        content: "Soup saved",
      }),
      envelope(11, "stelis.RunSucceeded", { runId: "cook", data: {} }),
    );
  });
  await settle();
  expect(tools().at(-1)).toEqual({
    status: "done",
    text: "Write: soup.md",
    output: undefined,
  });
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
});
