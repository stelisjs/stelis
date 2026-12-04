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
    vi.fn(async () => json({ channel: {}, messages: [] })),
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
        channelId="one"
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
    ".stelis-chat-note-actions button",
  ),
];

const labelsOf = (message: Element) =>
  actionsOf(message).map((button) => button.getAttribute("aria-label"));

const notes = (log: Element) => [...log.querySelectorAll(".stelis-chat-note")];

const attachment = {
  attachmentId: "file",
  filename: "draft.pdf",
  mediaType: "application/pdf",
  size: 42,
};

test("a user message is a bubble on the right and a bot message is a card under the bot's face and name, drawn as markdown", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Add an image viewer" },
    { id: "b", from: "bot", text: "Done.\n\n- **Toolbar** with a button" },
  ]);
  const [user, bot] = notes(log);

  expect(user!.tagName).toBe("DIV");
  expect(user!.querySelector(".st\\:bg-primary")?.textContent).toBe(
    "Add an image viewer",
  );
  expect(bot!.tagName).toBe("ARTICLE");
  expect(bot!.getAttribute("aria-label")).toBe("notes");
  expect(bot!.querySelector("strong")?.textContent).toBe("notes");
  expect(bot!.querySelector("svg, img")).not.toBeNull();
  expect(bot!.querySelector("p")?.textContent).toBe("Done.");
  expect(bot!.querySelector("li")?.innerHTML).toBe(
    "<strong>Toolbar</strong> with a button",
  );
});

test("a bot's messages that follow each other share its face and name", async () => {
  const log = await render([
    { id: "b1", from: "bot", text: "First" },
    { id: "b2", from: "bot", text: "Second" },
  ]);
  const [first, second] = notes(log);

  expect(first!.querySelector("strong")?.textContent).toBe("notes");
  expect(second!.querySelector("strong")).toBeNull();
});

test("attachments stay inside the message that carries them", async () => {
  const log = await render([
    { id: "u", from: "user", text: "The draft", attachments: [attachment] },
    { id: "b", from: "bot", text: "The review", attachments: [attachment] },
  ]);
  const [user, bot] = notes(log);

  expect(
    user!.querySelector(".st\\:bg-primary .stelis-chat-attachment"),
  ).not.toBeNull();
  expect(
    bot!.querySelector(".st\\:rounded-tl-md .stelis-chat-attachment"),
  ).not.toBeNull();
});

test("each message offers its actions, each with a label and a title", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Summarize" },
    { id: "b", from: "bot", text: "Done", runId: "run" },
  ]);
  const [user, bot] = notes(log);

  expect(labelsOf(user!)).toEqual(["Copy", "Reply in thread"]);
  expect(labelsOf(bot!)).toEqual([
    "Copy",
    "Reply in thread",
    "Message options",
  ]);
  for (const button of actionsOf(bot!)) {
    expect(button.disabled).toBe(false);
    expect(button.title).toBe(button.getAttribute("aria-label"));
  }
});

test("a message with no text has nothing to copy", async () => {
  const log = await render([
    { id: "b", from: "bot", text: "", attachments: [attachment] },
  ]);
  expect(labelsOf(notes(log)[0]!)).toEqual(["Reply in thread"]);
});

test("Copy puts the text of the message on the clipboard and reports it", async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockResolvedValue(undefined);
  const log = await render([
    { id: "u", from: "user", text: "Add soup" },
    { id: "b", from: "bot", text: "Soup saved" },
  ]);
  const bot = log.querySelector("article.stelis-chat-note")!;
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

test("while a bot works, a line under the last message names it and says its session is in progress", async () => {
  const log = await render([{ id: "u", from: "user", text: "Add soup" }], true);
  const status = log.querySelector(".stelis-chat-status-line");

  expect(status?.previousElementSibling?.classList).toContain(
    "stelis-chat-note",
  );
  expect(status?.textContent).toBe("@notes: session in progress…");
});
