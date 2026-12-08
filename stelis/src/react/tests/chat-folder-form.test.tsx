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
  mount,
  settle,
  submit,
  type,
  waitFor,
  type Mounted,
} from "../../../test/helpers/react.js";
import { reviveEnvelope } from "../../client/http.js";
import { chatProjection } from "../../core/bots/projections/chat-projection.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import {
  ChatConversation,
  StelisProvider,
  type ChatConversationProps,
} from "../index.js";
import {
  done,
  json,
  payloads,
  rejected,
  systemRequest,
} from "./system-fetch.js";

let mounted: Mounted | undefined;
let fetch: ReturnType<typeof vi.fn>;
let refuse: string | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  refuse = undefined;
  fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const type = systemRequest(url, init)?.type;
    if (type === "stelis.SetThreadDirectory") {
      return refuse === undefined ? done() : rejected(refuse);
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

const ask = (position: number, messageId: string, threadId?: string) =>
  envelope(position, "stelis.ChannelSystemMessagePosted", {
    channelId: "dm",
    messageId,
    ...(threadId === undefined ? {} : { threadId }),
    content: "Which folder does Scout work in?",
    mentions: [],
    data: { ask: "directory", bots: ["scout"] },
  });

const history = [
  envelope(1, "stelis.ChannelOpened", {
    channelId: "dm",
    name: "Scout",
    bots: [{ bot: "scout", notify: "all" }],
    direct: true,
  }),
  envelope(2, "stelis.ChannelMessageReceived", {
    channelId: "dm",
    messageId: "find",
    content: "Find this week's write-ups",
    mentions: [],
  }),
  ask(3, "asked"),
  envelope(4, "stelis.ChannelMessageSent", {
    channelId: "dm",
    authorId: "scout",
    messageId: "post",
    content: "A finding",
    mentions: [],
  }),
  envelope(5, "stelis.ChannelMessageReceived", {
    channelId: "dm",
    messageId: "about",
    threadId: "post",
    content: "About this",
    mentions: [],
  }),
  ask(6, "asked-in-thread", "post"),
].map((entry) => reviveEnvelope({ ...entry } as Envelope));

async function render(props: Partial<ChatConversationProps> = {}) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <ChatConversation bot="scout" {...props} />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(6, {
      "stelis.chat": history.reduce(
        chatProjection.reduce,
        chatProjection.initial(),
      ),
    });
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

const form = (root: ParentNode) =>
  root.querySelector('form[aria-label="Folder"]');
const input = (root: ParentNode) =>
  root.querySelector<HTMLInputElement>('input[aria-label="Folder"]');

test("the chat's question for a folder takes a path, shows why the server refused it, and shows the folder once it is set", async () => {
  const root = await render();
  expect(root.textContent).toContain("Which folder does Scout work in?");
  expect(root.textContent).not.toContain("Choose folder…");
  const button = form(root)?.querySelector('button[type="submit"]');
  expect(button?.hasAttribute("disabled")).toBe(true);

  refuse = 'There is no folder at "/gone".';
  await type(input(root), "/gone");
  await submit(form(root));
  await waitFor(() => root.querySelector('[role="alert"]') !== null);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe(
    'There is no folder at "/gone".',
  );
  expect(input(root)?.getAttribute("aria-invalid")).toBe("true");

  refuse = undefined;
  await type(input(root), " /work ");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  await submit(form(root));
  await settle();
  expect(payloads(fetch, "stelis.SetThreadDirectory")).toEqual([
    { channelId: "dm", cwd: "/gone" },
    { channelId: "dm", cwd: "/work" },
  ]);

  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(7, "stelis.ThreadDirectorySet", {
        channelId: "dm",
        cwd: "/work",
      }),
    );
  });
  await settle();
  expect(form(root)).toBeNull();
  expect(root.textContent).toContain("Works in /work");
});

test("in a thread, the question sets the thread's folder, and the thread shows its conversation's folder once that is set", async () => {
  const root = await render({ threadId: "post" });
  await type(input(root), "/thread");
  await submit(form(root));
  await settle();
  expect(payloads(fetch, "stelis.SetThreadDirectory")).toEqual([
    { channelId: "dm", threadId: "post", cwd: "/thread" },
  ]);

  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(7, "stelis.ThreadDirectorySet", {
        channelId: "dm",
        cwd: "/work",
      }),
    );
  });
  await settle();
  expect(form(root)).toBeNull();
  expect(root.textContent).toContain("Works in /work");
});
