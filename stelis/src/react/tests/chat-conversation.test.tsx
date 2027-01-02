// @vitest-environment happy-dom
import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act, createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { reviveEnvelope } from "../../client/http.js";
import { chatProjection } from "../../core/bots/projections/chat-projection.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import {
  ChatConversation,
  StelisProvider,
  type ChatConversationHandle,
  type ChatConversationProps,
} from "../index.js";
import { botAvatar } from "../chat-bot-avatars.js";
import { bodyColor } from "../squishmoji/color.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const type = systemRequest(url, init)?.type;
    if (type === "stelis.SendChannelMessage") {
      return done({ channelId: "book", messageId: "sent" });
    }
    if (type === "stelis.ResetChannelSession") {
      return done({ reset: true });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const history = [
  envelope(1, "stelis.ChannelOpened", {
    channelId: "book",
    name: "stelis",
    bots: [{ bot: "stelis", notify: "all" }],
    direct: true,
  }),
  envelope(2, "stelis.ChannelMessageSent", {
    channelId: "book",
    authorId: "stelis",
    messageId: "issue-1",
    content: "Issue #1",
    mentions: [],
  }),
  envelope(3, "stelis.ChannelMessageReceived", {
    channelId: "book",
    messageId: "ask",
    replyTo: "issue-1",
    content: "Fix the title",
    mentions: [],
  }),
  envelope(4, "stelis.ChannelMessageSent", {
    channelId: "book",
    authorId: "stelis",
    messageId: "answer",
    content: "Done",
    mentions: [],
  }),
  envelope(5, "stelis.ChannelMessageReceived", {
    channelId: "book",
    messageId: "hello",
    content: "Hello",
    mentions: [],
  }),
].map((entry) => reviveEnvelope({ ...entry } as Envelope));

async function render(
  props: Partial<ChatConversationProps> = {},
  events: readonly Envelope[] = history,
) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <ChatConversation bot="stelis" {...props} />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(5, {
      "stelis.chat": events.reduce(
        chatProjection.reduce,
        chatProjection.initial(),
      ),
    });
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

const log = (root: ParentNode) =>
  root.querySelector('[role="log"]')?.textContent;

const replying = (root: ParentNode) =>
  root.querySelector(".stelis-chat-replying");

async function newSession(root: ParentNode) {
  await click(root.querySelector('[aria-label="Add to message"]'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return [...root.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "New session",
  );
}

test("shows every message, a reply quoting the first line of the message it answers above its own", async () => {
  const root = await render();

  expect(log(root)).toBe("Issue #1Issue #1Fix the titleDoneHello");
  const reply = root.querySelectorAll(".stelis-chat-note")[1]!;
  const quote = reply.querySelector('[aria-label^="In reply to"]');
  expect(quote?.getAttribute("aria-label")).toBe("In reply to: Issue #1");
  expect(quote?.nextElementSibling?.textContent).toContain("Fix the title");
});

test("Reply on a message quotes it in the composer, and the message sent replies to it", async () => {
  const root = await render();
  const issue = root.querySelectorAll(".stelis-chat-note")[0]!;

  await click(issue.querySelector('[aria-label="Reply"]'));
  expect(replying(root)?.textContent).toBe("Replying to stelis Issue #1");
  expect(root.activeElement).toBe(root.querySelector("textarea"));
  await type(root.querySelector("textarea"), "Which title?");
  await submit(root.querySelector("form"));

  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    {
      bot: "stelis",
      channelId: "book",
      content: "Which title?",
      replyTo: "issue-1",
    },
  ]);
  expect(replying(root)).toBeNull();
});

test("Cancel reply leaves the message to send replying to nothing", async () => {
  const root = await render();
  const hello = root.querySelectorAll(".stelis-chat-note")[3]!;

  await click(hello.querySelector('[aria-label="Reply"]'));
  expect(replying(root)?.textContent).toBe("Replying to yourself Hello");
  await click(root.querySelector('[aria-label="Cancel reply"]'));
  expect(replying(root)).toBeNull();
  await type(root.querySelector("textarea"), "Never mind");
  await submit(root.querySelector("form"));

  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    { bot: "stelis", channelId: "book", content: "Never mind" },
  ]);
});

test("shows and sends into the channel it is given in place of the bot's direct message", async () => {
  localStorage.setItem("stelis.chat.showSystemMessages", "true");
  const root = await render({ channelId: "issues" }, [
    ...history,
    ...[
      envelope(6, "stelis.ChannelOpened", {
        channelId: "issues",
        name: "Issues",
        bots: [{ bot: "stelis", notify: "all" }],
      }),
      envelope(7, "stelis.ChannelSystemMessagePosted", {
        channelId: "issues",
        messageId: "issue-2",
        content: "Issue #2",
        mentions: [],
      }),
    ].map((entry) => reviveEnvelope({ ...entry } as Envelope)),
  ]);

  expect(log(root)).toBe("Issue #2");
  await type(root.querySelector("textarea"), "Plan it");
  await submit(root.querySelector("form"));
  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    { bot: "stelis", channelId: "issues", content: "Plan it" },
  ]);
});

test("lays a direct message out as notes: the bot's as plain text without its name, the user's as bubbles in the bot's colour, each with the actions it offers", async () => {
  const root = await render();
  const notes = [...root.querySelectorAll(".stelis-chat-note")];

  expect(notes.map((note) => note.tagName)).toEqual([
    "ARTICLE",
    "DIV",
    "ARTICLE",
    "DIV",
  ]);
  expect(notes.map((note) => note.getAttribute("aria-label"))).toEqual([
    "stelis",
    null,
    "stelis",
    null,
  ]);
  expect(notes[1]!.querySelector(".stelis-chat-note-bubble")?.textContent).toBe(
    "Fix the title",
  );
  expect(
    notes[1]!.querySelector<HTMLElement>(".stelis-chat-note-bubble")!.style
      .backgroundImage,
  ).toContain(bodyColor(botAvatar("stelis").seed));
  expect(notes[2]!.querySelector(".stelis-chat-note-author")).toBeNull();
  expect(notes[2]!.querySelector(".stelis-chat-note-face")).toBeNull();
  expect(notes[2]!.querySelector(".stelis-chat-note-text p")?.textContent).toBe(
    "Done",
  );
  expect(
    notes.map((note) =>
      [...note.querySelectorAll(".stelis-chat-note-actions button")].map(
        (button) => button.getAttribute("aria-label"),
      ),
    ),
  ).toEqual([["Reply"], ["Reply"], ["Reply"], ["Reply"]]);
});

test("focus puts the cursor in the composer", async () => {
  const composer = createRef<ChatConversationHandle>();
  const root = await render({ ref: composer });
  act(() => composer.current!.focus());
  expect(root.activeElement).toBe(root.querySelector("textarea"));
});

test("divides the messages where a new session starts, and starts one from New session", async () => {
  const reset = [
    ...history,
    envelope(6, "stelis.ChannelSessionReset", { channelId: "book" }),
    envelope(7, "stelis.ChannelMessageReceived", {
      channelId: "book",
      messageId: "again",
      content: "Again",
      mentions: [],
    }),
  ].map((entry) => reviveEnvelope({ ...entry } as Envelope));
  const root = await render({ offerNewSession: true }, reset);

  expect(log(root)).toBe(
    "Issue #1Issue #1Fix the titleDoneHelloNew session from hereAgain",
  );
  expect(
    root.querySelector('[role="separator"]')?.getAttribute("aria-label"),
  ).toBe("New session from here");
  expect(root.querySelector('[role="separator"]')?.parentElement).toBe(
    root.querySelector('[role="log"]'),
  );

  await click((await newSession(root)) ?? null);
  expect(payloads(fetch, "stelis.ResetChannelSession")).toEqual([
    { channelId: "book" },
  ]);
});

test("draws an entry renderEntry answers for in the page, at the entry's place among the messages", async () => {
  const root = await render({
    renderEntry: (entry) =>
      entry.id === "ask" ? <article>{entry.text} card</article> : undefined,
  });

  expect(log(root)).toBe("Issue #1DoneHello");
  expect(root.querySelector(".stelis-chat-scroller")).toBeNull();
  const [, second] = root.querySelector('[role="log"]')!.children;
  expect(second!.matches('slot[name="ask"]')).toBe(true);
  expect(root.host.querySelector('[slot="ask"] article')?.textContent).toBe(
    "Fix the title card",
  );
});

test("draws aside in the page, beside the messages in the area that scrolls", async () => {
  const root = await render({ aside: <nav>Steps</nav> });

  const messages = root.querySelector('[role="log"]')!;
  const [first, second] = messages.parentElement!.children;
  expect(messages.parentElement!.className).toBe("stelis-chat-scroller");
  expect(first).toBe(messages);
  const slot = second!.querySelector("slot")!;
  expect(
    root.host.querySelector(`[slot="${slot.getAttribute("name")}"] nav`)
      ?.textContent,
  ).toBe("Steps");
  expect(log(root)).toContain("Fix the title");
  expect(log(root)).not.toContain("Steps");
});

test("leaves out an entry renderEntry returns null for, and passes each entry's place among the shown entries", async () => {
  const root = await render({
    renderEntry: (entry, index, entries) => {
      if (entry.id === "ask") {
        return null;
      }
      return entry.id === "answer" ? (
        <article>
          {index + 1} of {entries.length}, after {entries[index - 1]?.id}
        </article>
      ) : undefined;
    },
  });

  expect(log(root)).toBe("Issue #1Hello");
  expect(root.querySelector('slot[name="ask"]')).toBeNull();
  expect(root.host.querySelector('[slot="ask"]')).toBeNull();
  expect(root.host.querySelector('[slot="answer"] article')?.textContent).toBe(
    "3 of 4, after ask",
  );
});

test("draws a bot message renderEntry answers for in the page in place of its note", async () => {
  const root = await render({
    renderEntry: (entry) =>
      entry.id === "answer" ? (
        <article>{entry.text} by stelis</article>
      ) : undefined,
  });

  const notes = [...root.querySelectorAll(".stelis-chat-note")];
  expect(notes.map((note) => note.textContent)).toEqual([
    "Issue #1",
    "Issue #1Fix the title",
    "Hello",
  ]);
  expect(
    root
      .querySelector('[role="log"]')!
      .children[2]?.matches('slot[name="answer"]'),
  ).toBe(true);
  expect(root.host.querySelector('[slot="answer"] article')?.textContent).toBe(
    "Done by stelis",
  );
});

test("draws the line renderStatus answers for in the page while the bot works, with the bot of its session", async () => {
  const root = await render(
    {
      renderStatus: ({ bot, runId }) => (
        <p>
          @{bot} is working in {runId}
        </p>
      ),
    },
    [
      ...history,
      reviveEnvelope({
        ...envelope(6, "stelis.RunStarted", {
          runId: "run-1",
          runType: BOT_SESSION_RUN_TYPE,
          tags: { channelId: "book", bot: "stelis" },
        }),
        correlationId: "book",
      } as Envelope),
    ],
  );

  const messages = root.querySelector('[role="log"]')!;
  const slot = messages.lastElementChild!;
  expect(slot.matches("slot")).toBe(true);
  expect(
    root.host.querySelector(`[slot="${slot.getAttribute("name")}"] p`)
      ?.textContent,
  ).toBe("@stelis is working in run-1");
  expect(log(root)).not.toContain("thinking…");
});

test("draws footer in the page, between the messages and the composer", async () => {
  const root = await render({ footer: <section>Workflow</section> });

  const conversation = root.querySelector(".stelis-chat-conversation")!;
  const children = [...conversation.children];
  const slot = conversation.querySelector(":scope > slot")!;
  expect(children.indexOf(slot)).toBe(
    children.indexOf(root.querySelector('[role="log"]')!) + 1,
  );
  expect(children.indexOf(slot)).toBe(
    children.indexOf(root.querySelector("form")!) - 1,
  );
  expect(
    root.host.querySelector(`[slot="${slot.getAttribute("name")}"] section`)
      ?.textContent,
  ).toBe("Workflow");
  expect(log(root)).not.toContain("Workflow");
});

test("draws an empty message that is not a string in the page", async () => {
  const root = await render({ emptyMessage: <h4>Nothing here yet</h4> }, [
    history[0]!,
  ]);

  const slot = root.querySelector(".stelis-chat-empty slot")!;
  expect(
    root.host.querySelector(`[slot="${slot.getAttribute("name")}"] h4`)
      ?.textContent,
  ).toBe("Nothing here yet");
});
