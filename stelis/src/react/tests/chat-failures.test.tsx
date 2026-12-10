// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act, useState } from "react";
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
const failureMessage = "The bot could not finish. Send a message to try again.";

const notes = () =>
  [...chatRoot().querySelectorAll('[role="log"] .stelis-chat-note')].map(
    (note) =>
      note.querySelector(".stelis-chat-note-bubble, p:not([role])")
        ?.textContent,
  );
const working = () =>
  chatRoot().querySelector('[role="log"] .stelis-chat-status-line');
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

test.each([false, true])(
  "keeps failed sessions in message order, replay: %s",
  async (replay) => {
    const history = [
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
        runId: "failed-run",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
    ];
    const failure = envelope(5, "stelis.RunFailed", {
      runId: "failed-run",
      data: { reason: "Claude unavailable" },
    });
    const later = [
      envelope(6, "stelis.ChannelMessageReceived", {
        channelId: "book",
        messageId: "retry",
        content: "Try again",
        mentions: [],
      }),
      envelope(7, "stelis.RunStarted", {
        runId: "success",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
      envelope(8, "stelis.ChannelMessageSent", {
        channelId: "book",
        authorId: bot.id,
        messageId: "reply",
        content: "Soup saved",
        mentions: [],
      }),
      envelope(9, "stelis.RunSucceeded", { runId: "success", data: {} }),
      envelope(10, "stelis.ChannelOpened", {
        channelId: "another-chat",
        name: "another-bot",
        bots: [{ bot: "another-bot", notify: "all" }],
        direct: true,
      }),
      envelope(11, "stelis.RunStarted", {
        runId: "other-chat",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "another-chat" },
      }),
      envelope(12, "stelis.RunFailed", { runId: "other-chat", data: {} }),
      {
        ...envelope(13, "stelis.RunStarted", {
          runId: "handler-step",
          runType: "stelis.step",
          tags: { channelId: "book" },
        }),
        correlationId: "book",
      },
      {
        ...envelope(14, "stelis.RunFailed", {
          runId: "handler-step",
          data: {},
        }),
        correlationId: "book",
      },
    ];
    let translate!: (text: string) => void;
    function App() {
      const [failed, setFailed] = useState<string>();
      translate = setFailed;
      return (
        <StelisProvider url="http://stelis.test">
          <Chat dynamicBots open labels={failed ? { failed } : undefined} />
        </StelisProvider>
      );
    }
    mounted = await mount(<App />);
    await act(async () => {
      MockWebSocket.last.deliver(
        ...history,
        ...(replay ? [failure, ...later] : []),
      );
      MockWebSocket.last.caughtUp();
    });
    await settle();
    await click(chatRoot().querySelector(".stelis-chat-bot-row"));
    if (!replay) {
      expect(working()).not.toBeNull();
      await act(async () => MockWebSocket.last.deliver(failure));
      await settle();
      expect(
        chatRoot().querySelector(".stelis-chat-preview")?.textContent,
      ).toBe(failureMessage);
      expect(working()).toBeNull();
      await act(async () => MockWebSocket.last.deliver(failure, ...later));
      await settle();
    }
    expect(notes()).toEqual([
      "Add soup",
      failureMessage,
      "Try again",
      "Soup saved",
    ]);
    expect(
      chatRoot().querySelectorAll('[role="log"] article.stelis-chat-note'),
    ).toHaveLength(1);
    const translated =
      "Bot nije uspio dovršiti zadatak. Pošaljite poruku za ponovni pokušaj.";
    await act(async () => translate(translated));
    expect(notes()).toEqual([
      "Add soup",
      translated,
      "Try again",
      "Soup saved",
    ]);
  },
);

test.each([false, true])(
  "a persisted completion follows the reply of its run without naming the bot of the direct message, and does not hide a newer run, replay: %s",
  async (replay) => {
    mounted = await mount(
      <StelisProvider url="http://stelis.test">
        <Chat dynamicBots open />
      </StelisProvider>,
    );
    const history = [
      envelope(1, "stelis.DynamicBotCreated", bot),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "book",
        name: bot.id,
        bots: [{ bot: bot.id, notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.RunStarted", {
        runId: "old",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
      {
        ...envelope(4, "stelis.ChannelMessageSent", {
          channelId: "book",
          authorId: bot.id,
          messageId: "reply",
          content: "Final answer",
          mentions: [],
        }),
        runId: "old",
      },
      envelope(5, "stelis.RunSucceeded", { runId: "old", data: {} }),
      envelope(6, "stelis.RunStarted", {
        runId: "new",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
    ];
    const completion = {
      ...envelope(7, "stelis.ChannelMessageSent", {
        channelId: "book",
        authorId: bot.id,
        messageId: "notice",
        content: "Session finished",
        notice: "session-finished",
        mentions: [],
      }),
      runId: "old",
    };
    await act(async () => {
      MockWebSocket.last.deliver(...history, ...(replay ? [completion] : []));
      MockWebSocket.last.caughtUp();
    });
    await settle();
    await click(chatRoot().querySelector(".stelis-chat-bot-row"));
    if (!replay) {
      await act(async () => MockWebSocket.last.deliver(completion));
    }
    await settle();
    expect(notes()).toEqual(["Final answer", "Session finished"]);
    expect(
      chatRoot().querySelectorAll('[role="log"] .stelis-chat-note-author'),
    ).toHaveLength(0);
    expect(working()).not.toBeNull();
  },
);
