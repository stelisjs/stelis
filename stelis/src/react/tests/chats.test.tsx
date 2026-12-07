// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import { mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { reviveEnvelope } from "../../client/http.js";
import { chatProjection } from "../../core/bots/projections/chat-projection.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import { StelisProvider, useChats } from "../index.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ events: [] })),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const opened = envelope(1, "stelis.ChannelOpened", {
  channelId: "scout-dm",
  name: "Scout",
  bots: [{ bot: "scout", notify: "all" }],
  direct: true,
});
const asked = envelope(2, "stelis.ChannelMessageReceived", {
  channelId: "scout-dm",
  messageId: "question",
  content: "Anything new?",
  mentions: [],
});
const answered = envelope(3, "stelis.ChannelMessageSent", {
  channelId: "scout-dm",
  authorId: "scout",
  messageId: "answer",
  threadId: "question",
  content: "One write-up.",
  mentions: [],
});

const states = {
  "stelis.chat": [opened, asked]
    .map((entry) => reviveEnvelope({ ...entry } as Envelope))
    .reduce(chatProjection.reduce, chatProjection.initial()),
};

function Direct({ bot }: { bot: string }) {
  const channelId = useChats((chats) => chats.direct[bot]);
  return <p data-direct={bot}>{channelId}</p>;
}

function Entries({ channelId }: { channelId: string }) {
  const entries = useChats((chats) => chats.chats[channelId]);
  return (
    <ul>
      {entries?.map((entry) => (
        <li key={entry.id}>{entry.text}</li>
      ))}
    </ul>
  );
}

test("reads the chat from the snapshot the stream starts at and the events after it", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Direct bot="scout" />
      <Entries channelId="scout-dm" />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(2, states);
    MockWebSocket.last.deliver(answered);
    MockWebSocket.last.caughtUp();
  });
  await settle();

  const { container } = mounted;
  expect(container.querySelector('[data-direct="scout"]')?.textContent).toBe(
    "scout-dm",
  );
  expect(
    [...container.querySelectorAll("li")].map((item) => item.textContent),
  ).toEqual(["Anything new?", "One write-up."]);
});
