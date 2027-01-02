// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import { click, mount, type Mounted } from "../../../test/helpers/react.js";
import { botAvatar } from "../chat-bot-avatars.js";
import {
  Chat,
  StelisProvider,
  type ChatEntry,
  type ChatWidgetProps,
} from "../index.js";
import { bodyColor } from "../squishmoji/color.js";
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

async function render(
  entries: ChatEntry[],
  thinking = false,
  props: ChatWidgetProps = {},
) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        bot="notes"
        channelId="one"
        entries={entries}
        catchingUp={false}
        thinking={thinking}
        open
        {...props}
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

test("in a direct message the user's message is a bubble in the bot's colour and the bot's is plain text without its face or name, drawn as markdown", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Add an image viewer" },
    { id: "b", from: "bot", text: "Done.\n\n- **Toolbar** with a button" },
  ]);
  const [user, bot] = notes(log);

  const bubble = user!.querySelector<HTMLElement>(".stelis-chat-note-bubble");
  expect(user!.tagName).toBe("DIV");
  expect(bubble?.textContent).toBe("Add an image viewer");
  expect(bubble?.style.backgroundImage).toContain(
    bodyColor(botAvatar("notes").seed),
  );
  expect(bot!.tagName).toBe("ARTICLE");
  expect(bot!.getAttribute("aria-label")).toBe("notes");
  expect(bot!.querySelector(".stelis-chat-note-author")).toBeNull();
  expect(bot!.querySelector(".stelis-chat-note-face")).toBeNull();
  expect(bot!.querySelector(".stelis-chat-note-bubble")).toBeNull();
  expect(bot!.querySelector("p")?.textContent).toBe("Done.");
  expect(bot!.querySelector("li strong")?.textContent).toBe("Toolbar");
  expect(bot!.querySelector("li")?.textContent).toBe("Toolbar with a button");
});

test("draws an entry renderEntry answers for in the page, from the entry's data", async () => {
  const log = await render(
    [
      { id: "u", from: "user", text: "Hello" },
      {
        id: "b",
        from: "bot",
        text: "Which files should I read?",
        data: { widget: "files" },
      },
    ],
    false,
    {
      renderEntry: ({ text, data }) =>
        data?.widget === "files" ? <form aria-label={text} /> : undefined,
    },
  );

  expect(notes(log)).toHaveLength(1);
  expect(log.children[1]!.matches('slot[name="b"]')).toBe(true);
  const host = (log.getRootNode() as ShadowRoot).host;
  expect(
    host.querySelector('[slot="b"] form')?.getAttribute("aria-label"),
  ).toBe("Which files should I read?");
});

test("attachments stay inside the message that carries them", async () => {
  const log = await render([
    { id: "u", from: "user", text: "The draft", attachments: [attachment] },
    { id: "b", from: "bot", text: "The review", attachments: [attachment] },
  ]);
  const [user, bot] = notes(log);

  expect(
    user!.querySelector(".stelis-chat-note-bubble .stelis-chat-attachment"),
  ).not.toBeNull();
  expect(
    bot!.querySelector(".stelis-chat-note-text .stelis-chat-attachment"),
  ).not.toBeNull();
});

test("each message offers its actions below it, each with a label and a title", async () => {
  const log = await render([
    { id: "u", from: "user", text: "Summarize" },
    { id: "b", from: "bot", text: "Done", runId: "run" },
  ]);
  const [user, bot] = notes(log);

  expect(labelsOf(user!)).toEqual(["Reply"]);
  expect(labelsOf(bot!)).toEqual(["Reply", "Message options"]);
  for (const button of actionsOf(bot!)) {
    expect(button.disabled).toBe(false);
    expect(button.title).toBe(button.getAttribute("aria-label"));
  }
  expect(
    [user!, bot!].map(
      (message) =>
        message.querySelector(
          ".stelis-chat-note-bubble, .stelis-chat-note-text",
        )?.nextElementSibling?.className,
    ),
  ).toEqual([
    expect.stringContaining("stelis-chat-note-actions"),
    expect.stringContaining("stelis-chat-note-actions"),
  ]);
});

test("while a bot works, a line under the last message names it and says its session is in progress", async () => {
  const log = await render([{ id: "u", from: "user", text: "Add soup" }], true);
  const status = log.querySelector(".stelis-chat-status-line");

  expect(status?.previousElementSibling?.classList).toContain(
    "stelis-chat-note",
  );
  expect(status?.textContent).toBe("notes: session in progress…");
});
