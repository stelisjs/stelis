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
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { Chat, StelisProvider, useChats, type ChatShown } from "../index.js";
import { ago, firstLine } from "../chat-threads.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListBots":
        return json({
          bots: [
            { id: "lead", name: "Lead" },
            { id: "reviewer", name: "Reviewer" },
          ],
        });
      case "stelis.SendChannelMessage":
        return done({ channelId: request.payload.channelId, messageId: "m" });
      case "stelis.SetThreadStatus":
        return done({ channelId: request.payload.channelId });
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

const thread = (position: number, channelId: string, name: string) =>
  envelope(position, "stelis.ChannelOpened", {
    channelId,
    name,
    bots: [
      { bot: "reviewer", notify: "all" },
      { bot: "lead", notify: "mentions" },
    ],
    thread: { from: "lead-dm", by: "lead" },
  });

const history = [
  envelope(1, "stelis.ChannelOpened", {
    channelId: "lead-dm",
    name: "Lead",
    bots: [{ bot: "lead", notify: "all" }],
    direct: true,
  }),
  envelope(2, "stelis.ChannelMessageReceived", {
    channelId: "lead-dm",
    messageId: "ask",
    content: "Review the two drafts",
    mentions: [],
  }),
  thread(3, "t-intro", "Review the introduction"),
  envelope(4, "stelis.ChannelMessageSent", {
    channelId: "t-intro",
    authorId: "lead",
    messageId: "brief-intro",
    content: "Check the claims in the introduction.",
    mentions: [],
  }),
  thread(5, "t-methods", "Review the methods"),
  envelope(6, "stelis.ChannelMessageSent", {
    channelId: "t-methods",
    authorId: "lead",
    messageId: "brief-methods",
    content: "Check the sample sizes.",
    mentions: [],
  }),
  envelope(7, "stelis.ChannelMessageSent", {
    channelId: "t-methods",
    authorId: "reviewer",
    messageId: "report-methods",
    content: "Two sample sizes differ from the table.",
    mentions: [],
    done: true,
  }),
  envelope(8, "stelis.ThreadStatusSet", {
    channelId: "t-methods",
    status: "resolved",
    summary: "Two sample sizes need fixing",
  }),
];

function Page({ onShow }: { onShow?(shown: ChatShown): void }) {
  const channelId = useChats((chats) => chats.direct.lead);
  const entries = useChats((chats) => chats.chats["lead-dm"]);
  return (
    <Chat
      launcher="page"
      navigation={false}
      threads
      bot="lead"
      title="Lead"
      channelId={channelId}
      entries={entries ?? []}
      catchingUp={false}
      onShow={onShow}
    />
  );
}

async function render(onShow?: (shown: ChatShown) => void) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Page onShow={onShow} />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(...history);
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

async function deliver(...events: ReturnType<typeof envelope>[]) {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
}

const panel = () => chatRoot().querySelector(".stelis-chat-threads")!;
const groups = () =>
  [...panel().querySelectorAll(".stelis-chat-section")].map((section) => [
    section.querySelector(".stelis-chat-section-title")?.textContent,
    ...[...section.querySelectorAll(".stelis-chat-thread-row")].map((row) =>
      [
        row.querySelector("strong")?.textContent,
        row.querySelector(".stelis-chat-preview")?.textContent,
      ].join(": "),
    ),
  ]);
const row = (name: string) =>
  [...panel().querySelectorAll(".stelis-chat-thread-row")].find(
    (each) => each.querySelector("strong")?.textContent === name,
  ) ?? null;
const group = (label: string) =>
  panel().querySelector(
    `section[aria-label="${label}"] .stelis-chat-section-toggle`,
  );

test("draws the bot's conversation with its threads grouped by state beside it, and no list of bots", async () => {
  const root = await render();

  expect(root.querySelector(".stelis-chat-sidebar")).toBeNull();
  expect(
    root.querySelector('.stelis-chat-threaded-main [role="log"]')?.textContent,
  ).toContain("Review the two drafts");
  expect(groups()).toEqual([
    [
      "Idle · 1",
      "Review the introduction: Check the claims in the introduction.",
    ],
    ["Resolved · 1"],
  ]);

  await click(group("Resolved"));
  expect(groups()[1]).toEqual([
    "Resolved · 1",
    "Review the methods: Two sample sizes need fixing",
  ]);
});

test("a thread whose bot is at work is listed as working", async () => {
  await render();
  await deliver(
    envelope(9, "stelis.RunStarted", {
      runId: "run-1",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { bot: "reviewer", channelId: "t-intro" },
    }),
  );

  expect(groups()[0]).toEqual([
    "Working · 1",
    "Review the introduction: Reviewer working…",
  ]);
});

test("the conversation marks where each thread was opened, and the mark opens the thread in the panel", async () => {
  const root = await render();
  const notes = [
    ...root.querySelectorAll(
      ".stelis-chat-threaded-main .stelis-chat-thread-note",
    ),
  ];
  expect(notes.map((note) => note.textContent)).toEqual([
    "Review the introductionIdle",
    "Review the methodsResolved",
  ]);

  await click(notes[1]!);
  expect(
    panel().querySelector(".stelis-chat-thread-heading")?.textContent,
  ).toBe("Review the methodsResolved");
  expect(panel().querySelector('[role="log"]')?.textContent).toContain(
    "Two sample sizes differ from the table.",
  );
});

test("a message written in an opened thread goes to that thread, and the back button returns to the list", async () => {
  const shown: ChatShown[] = [];
  await render((each) => shown.push(each));
  await click(row("Review the introduction"));

  const composer = panel().querySelector(".stelis-chat-compose");
  expect(composer?.querySelector("textarea")?.placeholder).toBe(
    "Reply in thread",
  );
  await type(composer!.querySelector("textarea"), "Also check the abstract");
  await submit(composer);
  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    expect.objectContaining({
      channelId: "t-intro",
      content: "Also check the abstract",
    }),
  ]);
  expect(shown.at(-1)).toEqual({ screen: "chat", channelId: "t-intro" });

  await click(panel().querySelector('[aria-label="All threads"]'));
  expect(panel().querySelector(".stelis-chat-thread-heading")).toBeNull();
  expect(row("Review the introduction")).not.toBeNull();
  expect(shown.at(-1)).toEqual({
    screen: "chat",
    bot: "lead",
    channelId: "lead-dm",
  });
});

test("the person resolves an opened thread from its menu", async () => {
  await render();
  await click(row("Review the introduction"));
  await click(panel().querySelector('[aria-label="Thread options"]'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await click(
    [...chatRoot().querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Resolve",
    ) ?? null,
  );

  expect(payloads(fetch, "stelis.SetThreadStatus")).toEqual([
    { channelId: "t-intro", status: "resolved" },
  ]);
});

test("a thread counts the messages that arrived while it was not shown", async () => {
  await render();
  await deliver(
    envelope(9, "stelis.ChannelMessageSent", {
      channelId: "t-intro",
      authorId: "reviewer",
      messageId: "report-intro",
      content: "The first claim has no source.",
      mentions: [],
    }),
  );

  expect(
    row("Review the introduction")?.querySelector(".stelis-chat-row-unread")
      ?.textContent,
  ).toBe("1");
});

test("without threads the panel says so", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Page />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(history[0]!);
    MockWebSocket.last.caughtUp();
  });
  await settle();

  expect(panel().querySelector('[role="status"]')?.textContent).toBe(
    "No threads yet.",
  );
});

test("tells how long ago a thread had its last message", () => {
  const now = Date.parse("2026-03-01T12:00:00Z");
  expect(
    [
      "2026-03-01T11:59:40Z",
      "2026-03-01T11:48:00Z",
      "2026-03-01T08:00:00Z",
      "2026-02-26T12:00:00Z",
    ].map((at) => ago(at, now)),
  ).toEqual(["now", "12m", "4h", "3d"]);
});

test("a thread without a summary shows the first line of its latest message as plain text", () => {
  expect(
    firstLine(
      "I checked [main.tex](/documents/main.tex) against `refs.bib` and **flagged** 3 passages:\n\n- One",
    ),
  ).toBe("I checked main.tex against refs.bib and flagged 3 passages:");
  expect(firstLine("## Summary\nText")).toBe("Summary");
});
