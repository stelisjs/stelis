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
import { runProjection } from "../../core/runs/projections/run-list.js";
import {
  ChatConversation,
  StelisProvider,
  type ChatConversationHandle,
  type ChatConversationProps,
} from "../index.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  fetch = vi.fn(async (url: string, init?: RequestInit) =>
    systemRequest(url, init)?.type === "stelis.SendChatMessage"
      ? done({ chatId: "book", messageId: "sent" })
      : json({ plugins: [], queuedMessageIds: [] }),
  );
  vi.stubGlobal("fetch", fetch);
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const history = [
  envelope(1, "stelis.ChatOpened", { chatId: "book", bot: "stelis" }),
  envelope(2, "stelis.ChatMessageSent", {
    chatId: "book",
    bot: "stelis",
    messageId: "issue-1",
    content: "Issue #1",
  }),
  envelope(3, "stelis.ChatMessageReceived", {
    chatId: "book",
    bot: "stelis",
    messageId: "ask",
    threadId: "issue-1",
    content: "Fix the title",
  }),
  envelope(4, "stelis.ChatMessageSent", {
    chatId: "book",
    bot: "stelis",
    messageId: "answer",
    threadId: "issue-1",
    content: "Done",
  }),
  envelope(5, "stelis.ChatMessageReceived", {
    chatId: "book",
    bot: "stelis",
    messageId: "hello",
    content: "Hello",
  }),
].map((entry) => reviveEnvelope({ ...entry } as Envelope));

async function render(props: Partial<ChatConversationProps> = {}) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <ChatConversation bot="stelis" {...props} />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(5, {
      "stelis.chat": history.reduce(
        chatProjection.reduce,
        chatProjection.initial(),
      ),
      "stelis.runs": runProjection.initial(),
    });
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

const log = (root: ParentNode) =>
  root.querySelector('[role="log"]')?.textContent;

test("shows the top-level messages, and opens a message's thread through onOpenThread", async () => {
  const onOpenThread = vi.fn();
  const root = await render({ onOpenThread });

  expect(log(root)).toContain("Issue #1");
  expect(log(root)).toContain("Hello");
  expect(log(root)).not.toContain("Fix the title");
  const replies = root.querySelector(".stelis-chat-replies");
  expect(replies?.textContent).toBe("2 replies");

  await click(replies);
  expect(onOpenThread).toHaveBeenCalledWith("issue-1");
  await click(root.querySelectorAll('[aria-label="Reply in thread"]')[1]!);
  expect(onOpenThread).toHaveBeenLastCalledWith("hello");
});

test("offers no thread link without onOpenThread", async () => {
  const root = await render();
  expect(log(root)).toContain("Issue #1");
  expect(root.querySelector('[aria-label="Reply in thread"]')).toBeNull();
  expect(root.querySelector(".stelis-chat-replies")).toBeNull();
});

test("shows a thread's message and its replies, and sends into the thread", async () => {
  const root = await render({ threadId: "issue-1" });

  expect(log(root)).toBe("Issue #1Fix the titleDone");
  expect(root.querySelector('[aria-label="Reply in thread"]')).toBeNull();
  await type(root.querySelector("textarea"), "Rename it");
  await submit(root.querySelector("form"));

  expect(payloads(fetch, "stelis.SendChatMessage")).toEqual([
    {
      bot: "stelis",
      chatId: "book",
      content: "Rename it",
      threadId: "issue-1",
    },
  ]);
});

test("focus puts the cursor in the composer", async () => {
  const composer = createRef<ChatConversationHandle>();
  const root = await render({ ref: composer });
  act(() => composer.current!.focus());
  expect(root.activeElement).toBe(root.querySelector("textarea"));
});
