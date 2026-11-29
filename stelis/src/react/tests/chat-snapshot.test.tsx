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
  type Mounted,
} from "../../../test/helpers/react.js";
import { reviveEnvelope } from "../../client/http.js";
import { chatProjection } from "../../core/bots/projections/chat-projection.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import type { Projection } from "../../core/eventsourcing/definitions/projection.js";
import { runProjection } from "../../core/runs/projections/run-list.js";
import { Chat, StelisProvider } from "../index.js";
import { json, systemRequest } from "./system-fetch.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({ runId }: { runId: string }) => (
    <div data-terminal={runId} />
  ),
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const logged = (entries: ReturnType<typeof envelope>[]) =>
  entries.map((entry) => reviveEnvelope({ ...entry } as Envelope));

const folded = <State,>(
  source: Projection<State, unknown>,
  entries: Envelope[],
) => entries.reduce(source.reduce, source.initial());

function server(commands: Envelope[] = []) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    if (request?.type === "stelis.ListBots") {
      return json({ bots: [{ id: "keeper", name: "Keeper" }] });
    }
    if (request?.type === "stelis.ListDynamicBotTemplates") {
      return json({ templates: [] });
    }
    if (new URL(url).pathname === "/api/events") {
      return json({ events: commands });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const history = logged([
  envelope(1, "stelis.ChannelOpened", {
    channelId: "book",
    name: "Keeper",
    bots: [{ bot: "keeper", notify: "all" }],
    direct: true,
  }),
  envelope(2, "stelis.ChannelMessageReceived", {
    channelId: "book",
    messageId: "question",
    content: "Earlier question",
    mentions: [],
  }),
  envelope(3, "stelis.ChannelMessageSent", {
    channelId: "book",
    authorId: "keeper",
    messageId: "reply",
    content: "Earlier reply",
    mentions: [],
  }),
]);

const states = {
  "stelis.chat": folded(chatProjection, history),
  "stelis.runs": folded(runProjection, []),
};

test("a stream that starts from a snapshot shows the history before it and the messages after it", async () => {
  server();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(3, states);
    MockWebSocket.last.deliver(
      envelope(4, "stelis.ChannelMessageSent", {
        channelId: "book",
        authorId: "keeper",
        messageId: "late",
        content: "Live reply",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));

  const log = chatRoot().querySelector('[role="log"]')?.textContent;
  expect(log).toContain("Earlier question");
  expect(log).toContain("Earlier reply");
  expect(log).toContain("Live reply");
});

test("a snapshot without the chat's states reports how to add them", async () => {
  server();
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(3, { page: {} });
    MockWebSocket.last.caughtUp();
  });
  await settle();

  expect(reported).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.stringContaining("channelSnapshots"),
    }),
  );
});

test("a run whose command came before the snapshot reads the command from the log", async () => {
  const payload = { sessionType: "review", values: { issueNum: "7" } };
  const command = {
    ...envelope(1, "stelis.RunAgentSession", payload),
    kind: "command" as const,
  };
  const started = {
    ...envelope(2, "stelis.RunStarted", {
      runId: "r1",
      runType: "stelis.step",
      tags: {
        handler: "stelis.RunAgentSession",
        command: "claude r1",
        session: { id: "r1", type: "review" },
        commandId: command.id,
      },
    }),
    correlationId: "flow",
  };
  const fetch = server(logged([command]));
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        open
        bots={[
          { bot: "notes", title: "Notes", entries: [], catchingUp: false },
        ]}
      />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.snapshot(2, {
      "stelis.chat": folded(chatProjection, []),
      "stelis.runs": folded(runProjection, logged([started])),
    });
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(
    chatRoot().querySelector('.stelis-chat-navigation [aria-label="Runs"]'),
  );
  await click(chatRoot().querySelector(".stelis-chat-run-row"));
  await settle();

  const asked = fetch.mock.calls
    .map(([url]) => new URL(url))
    .find((url) => url.pathname === "/api/events");
  expect(Object.fromEntries(asked!.searchParams)).toEqual({
    correlationId: "flow",
    kinds: "command",
    types: "stelis.RunAgentSession",
  });
  expect(
    chatRoot().querySelector(".stelis-chat-run-payload button")?.textContent,
  ).toBe("RunAgentSession");
});
