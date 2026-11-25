// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider, type ChatEntry } from "../index.js";
import { json } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      json({ chat: { waitingForMessage: false }, messages: [] }),
    ),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(entries: ChatEntry[], thinking = false) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        bot="notes"
        chatId="one"
        entries={entries}
        catchingUp={false}
        thinking={thinking}
        open
      />
    </StelisProvider>,
  );
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  return chatRoot().querySelector('[role="log"]')!;
}

const actionsOf = (message: Element) => [
  ...message.querySelectorAll<HTMLButtonElement>(
    ".stelis-chat-message-actions button",
  ),
];

const labelsOf = (message: Element) =>
  actionsOf(message).map((button) => button.getAttribute("aria-label"));

const attachment = {
  attachmentId: "file",
  filename: "draft.pdf",
  mediaType: "application/pdf",
  size: 42,
};

test("a user message is a bubble and a bot message is unboxed text", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Add an image viewer" },
    { id: "b", from: "bot", text: "Done.\n\n- **Toolbar** with a button" },
  ]);
  const [user, bot] = log.querySelectorAll(".stelis-chat-message");

  expect(user!.className).toBe("stelis-chat-message user");
  expect(user!.querySelector(".stelis-chat-bubble")?.textContent).toBe(
    "Add an image viewer",
  );
  expect(bot!.className).toBe("stelis-chat-message bot");
  expect(bot!.querySelector(".stelis-chat-bubble")).toBeNull();
  expect(bot!.querySelector(".stelis-chat-text")?.textContent).toBe(
    "Done.\n\n- **Toolbar** with a button",
  );
});

test("attachments stay inside the message that carries them", async () => {
  const log = await render([
    { id: "u", from: "user", text: "The draft", attachments: [attachment] },
    { id: "b", from: "bot", text: "The review", attachments: [attachment] },
  ]);
  const [user, bot] = log.querySelectorAll(".stelis-chat-message");

  expect(
    user!.querySelector(".stelis-chat-bubble .stelis-chat-attachment"),
  ).not.toBeNull();
  expect(
    bot!.querySelector(".stelis-chat-text .stelis-chat-attachment"),
  ).not.toBeNull();
});

test("the action row is part of a resting message, with a label and a tooltip on each action", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Summarize" },
    { id: "b", from: "bot", text: "Done", runId: "run" },
  ]);
  const [user, bot] = log.querySelectorAll(".stelis-chat-message");

  expect(labelsOf(user!)).toEqual(["Copy", "Reply in thread"]);
  expect(labelsOf(bot!)).toEqual([
    "Copy",
    "Reply in thread",
    "Session options",
  ]);
  for (const button of actionsOf(bot!)) {
    expect(button.disabled).toBe(false);
    await act(async () => button.focus());
    expect(
      chatRoot().getElementById(button.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe(button.getAttribute("aria-label"));
  }
});

test("a message with no text has nothing to copy", async () => {
  const log = await render([
    { id: "b", from: "bot", text: "", attachments: [attachment] },
  ]);
  expect(labelsOf(log.querySelector(".stelis-chat-message")!)).toEqual([
    "Reply in thread",
  ]);
});

test("Copy puts the text of the message on the clipboard and reports it", async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockResolvedValue(undefined);
  const log = await render([
    { id: "u", from: "user", text: "Add soup" },
    { id: "b", from: "bot", text: "Soup saved" },
  ]);
  const bot = log.querySelector(".stelis-chat-message.bot")!;
  const copy = bot.querySelector('[aria-label="Copy"]')!;
  expect(copy.hasAttribute("data-outcome")).toBe(false);

  await click(copy);
  await settle();

  expect(writeText).toHaveBeenCalledWith("Soup saved");
  expect(copy.getAttribute("data-outcome")).toBe("copied");
  expect(bot.querySelector('[role="status"]')?.textContent).toBe("Copied");
});

test("a refused clipboard write is reported on the message", async () => {
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
    new Error("denied"),
  );
  const log = await render([{ id: "b", from: "bot", text: "Soup saved" }]);
  const copy = log.querySelector('[aria-label="Copy"]')!;

  await click(copy);
  await settle();

  expect(copy.getAttribute("data-outcome")).toBe("failed");
  expect(log.querySelector('[role="status"]')?.textContent).toBe("Copy failed");
});

test("the status of a running bot is plain text under the last message", async () => {
  const log = await render([{ id: "u", from: "user", text: "Add soup" }], true);
  const status = log.querySelector(".stelis-chat-status-line");

  expect(status?.previousElementSibling?.className).toBe(
    "stelis-chat-message user",
  );
  expect(status?.textContent).toBe("thinking…");
  expect(status?.querySelector(".stelis-chat-bubble")).toBeNull();
});
