// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource, envelope } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { BOT_SESSION_TASK_TYPE } from "../../stelisTasks.js";
import { Chat, StelisProvider } from "../index.js";

let mounted: Mounted | undefined;
const bot = { id: "chef", name: "Chef", template: "claude", config: {}, version: 1 };
const failureMessage = "The bot could not finish. Send a message to try again.";
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/api/bots")
          ? { bots: [bot] }
          : url.endsWith("/api/dynamic-bot-templates")
            ? { templates: [] }
            : url.endsWith("/api/runs")
              ? { runs: [] }
              : { status: "idle", queuedMessageIds: [] },
      ),
    ),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

test.each([false, true])("keeps failed sessions in message order, replay: %s", async (replay) => {
  const history = [
    envelope(1, "stelis.DynamicBotCreated", bot),
    envelope(2, "stelis.ChatOpened", { chatId: "book", bot: bot.id }),
    envelope(3, "stelis.ChatMessageReceived", {
      chatId: "book",
      messageId: "request",
      content: "Add soup",
    }),
    envelope(4, "stelis.RunStarted", {
      taskId: "failed-run",
      taskType: BOT_SESSION_TASK_TYPE,
      input: { chatId: "book" },
    }),
  ];
  const failure = envelope(5, "stelis.RunFailed", {
    taskId: "failed-run",
    data: { reason: "Claude unavailable" },
  });
  const later = [
    envelope(6, "stelis.ChatMessageReceived", {
      chatId: "book",
      messageId: "retry",
      content: "Try again",
    }),
    envelope(7, "stelis.RunStarted", {
      taskId: "success",
      taskType: BOT_SESSION_TASK_TYPE,
      input: { chatId: "book" },
    }),
    envelope(8, "stelis.ChatMessageSent", {
      chatId: "book",
      messageId: "reply",
      content: "Soup saved",
    }),
    envelope(9, "stelis.RunSucceeded", { taskId: "success", data: {} }),
    envelope(10, "stelis.ChatOpened", {
      chatId: "another-chat",
      bot: "another-bot",
    }),
    envelope(11, "stelis.RunStarted", {
      taskId: "other-chat",
      taskType: BOT_SESSION_TASK_TYPE,
      input: { chatId: "another-chat" },
    }),
    envelope(12, "stelis.RunFailed", { taskId: "other-chat", data: {} }),
    {
      ...envelope(13, "stelis.RunStarted", {
        taskId: "workflow-step",
        taskType: "stelis.workflow.step",
        input: { chatId: "book" },
      }),
      correlationId: "book",
    },
    {
      ...envelope(14, "stelis.RunFailed", { taskId: "workflow-step", data: {} }),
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
    MockEventSource.last.deliver(...history, ...(replay ? [failure, ...later] : []));
    MockEventSource.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  if (!replay) {
    expect(chatRoot().querySelector(".stelis-chat-typing")).not.toBeNull();
    await act(async () => MockEventSource.last.deliver(failure));
    await settle();
    expect(chatRoot().querySelector(".stelis-chat-preview")?.textContent).toBe(failureMessage);
    expect(chatRoot().querySelector(".stelis-chat-typing")).toBeNull();
    await act(async () => MockEventSource.last.deliver(failure, ...later));
    await settle();
  }
  const bubbles = () =>
    [...chatRoot().querySelectorAll('[role="log"] .stelis-chat-bubble')].map(
      (entry) => entry.textContent,
    );
  expect(bubbles()).toEqual(["Add soup", failureMessage, "Try again", "Soup saved"]);
  expect(chatRoot().querySelectorAll('[role="log"] .system')).toHaveLength(1);
  const translated = "Bot nije uspio dovršiti zadatak. Pošaljite poruku za ponovni pokušaj.";
  await act(async () => translate(translated));
  expect(bubbles()).toEqual(["Add soup", translated, "Try again", "Soup saved"]);
});

test.each([false, true])(
  "persisted completion stays in order and does not hide a newer Run, replay: %s",
  async (replay) => {
    mounted = await mount(
      <StelisProvider url="http://stelis.test">
        <Chat dynamicBots open />
      </StelisProvider>,
    );
    const history = [
      envelope(1, "stelis.DynamicBotCreated", bot),
      envelope(2, "stelis.ChatOpened", { chatId: "book", bot: bot.id }),
      envelope(3, "stelis.RunStarted", {
        taskId: "old",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { chatId: "book" },
      }),
      envelope(4, "stelis.ChatMessageSent", {
        chatId: "book",
        messageId: "reply",
        content: "Final answer",
      }),
      envelope(5, "stelis.RunSucceeded", { taskId: "old", data: {} }),
      envelope(6, "stelis.RunStarted", {
        taskId: "new",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { chatId: "book" },
      }),
    ];
    const completion = {
      ...envelope(7, "stelis.ChatMessageSent", {
        chatId: "book",
        messageId: "notice",
        content: "Session finished",
        notice: "session-finished",
      }),
      taskId: "old",
    };
    await act(async () => {
      MockEventSource.last.deliver(...history, ...(replay ? [completion] : []));
      MockEventSource.last.caughtUp();
    });
    await settle();
    await click(chatRoot().querySelector(".stelis-chat-bot-row"));
    if (!replay) await act(async () => MockEventSource.last.deliver(completion));
    await settle();
    expect(chatRoot().querySelectorAll(".stelis-chat-completion")).toHaveLength(1);
    expect(chatRoot().querySelector(".stelis-chat-completion")?.textContent).toBe(
      "Session finished",
    );
    expect(chatRoot().querySelector(".stelis-chat-typing")).not.toBeNull();
    expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
      "Final answerSession finished",
    );
  },
);
