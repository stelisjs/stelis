// @vitest-environment happy-dom
import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { z } from "zod";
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
import { uiCommand } from "../../core/eventsourcing/definitions/command.js";
import { eventUnion } from "../../core/eventsourcing/definitions/event-union.js";
import { uiEvent } from "../../core/eventsourcing/definitions/event.js";
import { defineUiHandler } from "../../core/eventsourcing/definitions/ui-handler.js";
import {
  ChatPlace,
  MinimizeChatWindow,
  OpenChatWindow,
} from "../../core/system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { pageBridge } from "../../shared/page-bridge.js";
import { Chat, StelisProvider, type ChatWidgetProps } from "../index.js";
import { createStore } from "../store.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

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

const OpenChat = uiCommand(
  "OpenChat",
  z.object({
    channel: z.string(),
    thread: z.string().optional(),
    minimized: z.boolean().optional(),
  }),
);
const MinimizeChat = uiCommand("MinimizeChat", ChatPlace);
const Nothing = uiEvent("Nothing", z.object({}));

const app = createStore({
  commands: { OpenChat, MinimizeChat },
  handlers: [
    defineUiHandler({
      trigger: OpenChat,
      handler: async ({ payload }, { sendCommand }) => {
        await sendCommand(OpenChatWindow.create(payload));
      },
    }),
    defineUiHandler({
      trigger: MinimizeChat,
      handler: async ({ payload }, { sendCommand }) => {
        await sendCommand(MinimizeChatWindow.create(payload));
      },
    }),
  ],
  events: eventUnion(Nothing),
  initial: {},
  reduce: (state) => state,
});

function server() {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    switch (systemRequest(url, init)?.type) {
      case "stelis.ListBots":
        return json({
          bots: [
            {
              id: "researcher",
              name: "Researcher",
              description: "Looks for job ads on the web",
              avatar: "curious-lion",
            },
            { id: "deduplicator", name: "Deduplicator" },
            { id: "writer", name: "Writer" },
          ],
        });
      case "stelis.ListDynamicBotTemplates":
        return json({ templates: [] });
      case "stelis.ListWorkflows":
        return json({ workflows: [application] });
      case "stelis.SetThreadDirectory":
        return done();
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

let position = 0;

async function deliver(...events: [type: string, payload: object][]) {
  await act(async () => {
    MockWebSocket.last.deliver(
      ...events.map(([type, payload]) =>
        envelope(++position, `stelis.${type}`, payload),
      ),
    );
  });
  await settle();
}

const application = {
  id: "job",
  info: { name: "Application" },
  needsInput: true,
  parts: [
    { id: "worktree", requires: [], stages: [{ stage: "AddJobWorktree" }] },
    {
      id: "answer-form",
      requires: ["worktree"],
      stages: [{ stage: "AnswerForm", bot: "writer" }],
    },
  ],
};

async function render(props: Pick<ChatWidgetProps, "pickFolder"> = {}) {
  position = 0;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <app.StoreProvider>
        <Chat dynamicBots launcher="dock" {...props} />
      </app.StoreProvider>
    </StelisProvider>,
  );
  await deliver(
    [
      "ChannelOpened",
      {
        channelId: "searches",
        name: "Searches",
        bots: [
          { bot: "researcher", notify: "all" },
          { bot: "deduplicator", notify: "mentions" },
        ],
      },
    ],
    [
      "ChannelOpened",
      {
        channelId: "jobs",
        name: "Jobs",
        bots: [{ bot: "writer", notify: "mentions" }],
      },
    ],
    [
      "ChannelSystemMessagePosted",
      {
        channelId: "jobs",
        messageId: "job-1",
        content: "Job #1: Staff engineer at Globex",
        mentions: [],
      },
    ],
    [
      "ChannelMessageSent",
      {
        channelId: "jobs",
        threadId: "job-1",
        messageId: "reply-1",
        authorId: "writer",
        content: "Wrote the answers.",
      },
    ],
  );
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
}

async function send(type: string, payload: object) {
  const store = pageBridge().stores.find((each) => !each.system)!;
  await act(async () => {
    await store.dispatch(type, payload);
  });
  await settle();
}

const windows = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-window")].map((window) =>
    window.getAttribute("aria-label"),
  );
const bubbles = () =>
  [...chatRoot().querySelectorAll('button[aria-label^="Open chat: "]')].map(
    (bubble) => bubble.getAttribute("aria-label"),
  );
const button = (label: string, within: ParentNode = chatRoot()) =>
  within.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const windowOf = (title: string) =>
  chatRoot().querySelector<HTMLElement>(
    `.stelis-chat-window[aria-label="${title}"]`,
  )!;

test("an app opens a channel's window through its own store, and a minimized one is a bubble of two of its bots' faces", async () => {
  server();
  await render();
  expect(windows()).toEqual([]);

  await send("OpenChat", { channel: "searches", minimized: true });
  expect(windows()).toEqual([]);
  expect(bubbles()).toEqual(["Open chat: Searches"]);
  expect(
    chatRoot().querySelectorAll(
      'button[aria-label="Open chat: Searches"] .stelis-squishmoji, button[aria-label="Open chat: Searches"] svg',
    ).length,
  ).toBeGreaterThan(0);

  await click(button("Open chat: Searches"));
  expect(windows()).toEqual(["Searches"]);
  expect(bubbles()).toEqual([]);
  expect(windowOf("Searches").querySelector("header")?.textContent).toContain(
    "SearchesResearcher and Deduplicator",
  );
});

test("a thread's window is titled by its first message under its channel, and the channel's window opens it from its replies", async () => {
  server();
  await render();
  await send("OpenChat", { channel: "jobs" });

  await click(
    [...windowOf("Jobs").querySelectorAll("button")].find(
      (each) => each.textContent === "1 reply",
    ) ?? null,
  );
  expect(windows()).toEqual(["Jobs", "Job #1: Staff engineer at Globex"]);
  const thread = windowOf("Job #1: Staff engineer at Globex");
  expect(thread.querySelector("header")?.textContent).toContain("#Jobs");
  expect(thread.querySelector('[role="log"]')?.textContent).toContain(
    "Wrote the answers.",
  );

  await send("MinimizeChat", { channel: "jobs" });
  expect(windows()).toEqual(["Job #1: Staff engineer at Globex"]);
  expect(bubbles()).toEqual(["Open chat: Jobs"]);
});

test("three windows stay open, the oldest minimizes when a fourth opens, and − and × minimize and close", async () => {
  server();
  await render();
  await send("OpenChat", { channel: "searches" });
  await send("OpenChat", { channel: "jobs" });
  await send("OpenChat", { channel: "jobs", thread: "job-1" });
  expect(windows()).toEqual([
    "Searches",
    "Jobs",
    "Job #1: Staff engineer at Globex",
  ]);

  await click(button("Minimize chat", windowOf("Jobs")));
  expect(windows()).toEqual(["Searches", "Job #1: Staff engineer at Globex"]);
  expect(bubbles()).toEqual(["Open chat: Jobs"]);

  await click(button("Open chat: Jobs"));
  expect(windows()).toEqual([
    "Searches",
    "Job #1: Staff engineer at Globex",
    "Jobs",
  ]);

  await click(button("Close chat", windowOf("Searches")));
  expect(windows()).toEqual(["Job #1: Staff engineer at Globex", "Jobs"]);
  await click(button("Close chat", windowOf("Jobs")));
  expect(windows()).toEqual(["Job #1: Staff engineer at Globex"]);
});

test("Messages lists every channel and each thread with replies, and opens the one picked", async () => {
  server();
  await render();

  await click(button("Messages"));
  const listed = [
    ...chatRoot().querySelectorAll('[data-slot="popover-content"] li button'),
  ];
  expect(listed.map((each) => each.textContent)).toEqual([
    "SearchesResearcher and Deduplicator",
    "JobsWriter",
    "Job #1: Staff engineer at Globex#Jobs",
  ]);
  await click(listed[2]!);
  expect(windows()).toEqual(["Job #1: Staff engineer at Globex"]);
});

test("the members of a window are listed with what each bot does", async () => {
  server();
  await render();
  await send("OpenChat", { channel: "searches" });

  await click(
    windowOf("Searches").querySelector(
      'button[aria-label^="In this channel: "]',
    ),
  );
  const dialog = chatRoot().querySelector('[data-slot="dialog-content"]')!;
  expect(dialog.textContent).toContain(
    "Researcher @researcherLooks for job ads on the web",
  );
  expect(dialog.textContent).toContain("Deduplicator @deduplicator");
});

test("expand opens the full chat on the window's channel with its thread beside it", async () => {
  server();
  await render();
  await send("OpenChat", { channel: "jobs", thread: "job-1" });

  await click(button("Expand chat"));
  const panel = chatRoot().querySelector(".stelis-chat-panel")!;
  expect(panel.getAttribute("aria-label")).toBe("Jobs");
  expect(
    panel.querySelector('.stelis-chat-thread [role="log"]')?.textContent,
  ).toContain("Wrote the answers.");
});

const DIRECT = "direct-writer";
const NOTICE = {
  workflowRunId: "run-12",
  workflow: "job",
  key: "12",
  stage: "AnswerForm",
  stepId: "step-1",
  status: "asked",
};

async function writerDirectMessage() {
  await deliver([
    "ChannelOpened",
    {
      channelId: DIRECT,
      name: "Writer",
      bots: [{ bot: "writer", notify: "all" }],
      direct: true,
    },
  ]);
}

const noticed = [
  [
    "ChannelSystemMessagePosted",
    {
      channelId: DIRECT,
      messageId: "notice-1",
      content:
        'Stage "Answer form" of the workflow run "Job #12" (`run-12`) ended its turn without finishing:\n\nWhat is your notice period?',
      mentions: ["writer"],
      data: NOTICE,
    },
  ],
  [
    "ChannelMessageSent",
    {
      channelId: DIRECT,
      messageId: "asks-1",
      authorId: "writer",
      content: "The application form asks for your notice period.",
      mentions: [],
    },
  ],
] as [string, object][];

test("a bot's direct message opens in a window titled by the bot, and Messages lists it", async () => {
  server();
  await render();
  await writerDirectMessage();

  await click(button("Messages"));
  expect(
    [
      ...chatRoot().querySelectorAll('[data-slot="popover-content"] li button'),
    ].map((each) => each.textContent),
  ).toEqual([
    "SearchesResearcher and Deduplicator",
    "JobsWriter",
    "Job #1: Staff engineer at Globex#Jobs",
    "Writer",
  ]);
  await send("OpenChat", { channel: DIRECT });
  expect(windows()).toEqual(["Writer"]);
  expect(
    windowOf("Writer").querySelector("textarea")?.getAttribute("placeholder"),
  ).toBe("Message the bot…");
});

test("the dock opens a direct message's window when its bot writes there about a workflow, and once for that message", async () => {
  server();
  await render();
  await writerDirectMessage();
  await deliver(noticed[0]!);
  expect(windows()).toEqual([]);

  await deliver(noticed[1]!);
  expect(windows()).toEqual(["Writer"]);

  await click(button("Close chat", windowOf("Writer")));
  await deliver([
    "ChannelToolStarted",
    {
      channelId: DIRECT,
      bot: "writer",
      callId: "call-1",
      tool: "Read",
      summary: "Read cv.typ",
    },
  ]);
  expect(windows()).toEqual([]);
});

test("a minimized direct message shows that its bot waits for an answer about a workflow", async () => {
  server();
  await render();
  await writerDirectMessage();
  await deliver(...noticed);

  await click(button("Minimize chat", windowOf("Writer")));
  const waits = () =>
    button("Open chat: Writer")!.parentElement!.querySelector(
      ".stelis-chat-attention",
    );
  expect(waits()).not.toBeNull();

  await deliver([
    "ChannelMessageReceived",
    {
      channelId: DIRECT,
      messageId: "answer-1",
      content: "Three months.",
      mentions: [],
    },
  ]);
  expect(waits()).toBeNull();
});

test("a workflow notice in a window opens its run on Workflows", async () => {
  const fetch = server();
  await render();
  await writerDirectMessage();
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-12",
        key: "12",
        title: "Job #12",
        workflow: "job",
        parts: [
          { id: "worktree", requires: [] },
          { id: "answer-form", requires: ["worktree"] },
        ],
        stages: [
          { part: "worktree", stage: "AddJobWorktree" },
          { part: "answer-form", stage: "AnswerForm", bot: "writer" },
        ],
        input: { jobNum: 12 },
      },
    ],
    ...noticed,
  );

  const notice = [
    ...windowOf("Writer").querySelectorAll(".stelis-chat-note"),
  ].find((note) => note.textContent?.includes("Answer form"))!;
  expect(notice.textContent).toBe(
    'Stage "Answer form" of the workflow run "Job #12" (`run-12`) ended its turn without finishing Open the run',
  );
  await click(notice.querySelector("button"));
  const panel = chatRoot().querySelector(".stelis-chat-panel")!;
  expect(
    panel
      .querySelector('.stelis-chat-navigation [aria-current="page"]')
      ?.getAttribute("aria-label"),
  ).toBe("Workflows");
  expect(
    panel.querySelector(".stelis-chat-workflow-run-view strong")?.textContent,
  ).toBe("Job #12");
  expect(payloads(fetch, "stelis.ListWorkflows")).toHaveLength(1);
});

test("expand opens a direct message's window as the bot's direct message in the full chat", async () => {
  server();
  await render();
  await writerDirectMessage();
  await deliver(...noticed);

  await click(button("Expand chat", windowOf("Writer")));
  const panel = chatRoot().querySelector(".stelis-chat-panel")!;
  expect(panel.getAttribute("aria-label")).toBe("Writer");
  expect(panel.querySelector('[role="log"]')?.textContent).toContain(
    "The application form asks for your notice period.",
  );
});

test("a bot made while the page is open is shown by its name in the dock's windows without a reload", async () => {
  const fetch = server();
  await render();
  const listed = payloads(fetch, "stelis.ListBots").length;
  await deliver(
    [
      "DynamicBotCreated",
      {
        id: "01a25140-made",
        name: "Scout",
        template: "claude",
        config: {},
        avatar: "curious-lion",
      },
    ],
    [
      "ChannelOpened",
      {
        channelId: "research",
        name: "Research",
        bots: [{ bot: "01a25140-made", notify: "all" }],
      },
    ],
    [
      "ChannelMessageSent",
      {
        channelId: "research",
        messageId: "finding",
        authorId: "01a25140-made",
        content: "A finding",
        mentions: [],
      },
    ],
  );
  await send("OpenChat", { channel: "research" });

  const window = windowOf("Research");
  expect(window.querySelector("header")?.textContent).toContain(
    "ResearchScout",
  );
  expect(
    window
      .querySelector('[aria-label^="In this channel: "]')
      ?.getAttribute("aria-label"),
  ).toBe("In this channel: Scout");
  expect(window.querySelector('[role="log"]')?.textContent).toContain(
    "ScoutA finding",
  );
  expect(window.textContent).not.toContain("01a25140-made");
  expect(payloads(fetch, "stelis.ListBots").length).toBeGreaterThan(listed);
});

test("a thread whose first message is Markdown is titled by its first line as plain text, in its window and in Messages", async () => {
  server();
  await render();
  await deliver(
    [
      "ChannelMessageSent",
      {
        channelId: "jobs",
        messageId: "pick",
        authorId: "writer",
        content:
          "**Event sourcing pick of the week**\n\nArchiving old streams.",
        mentions: [],
      },
    ],
    [
      "ChannelMessageReceived",
      {
        channelId: "jobs",
        threadId: "pick",
        messageId: "why",
        content: "Why this one?",
        mentions: [],
      },
    ],
  );
  await send("OpenChat", { channel: "jobs", thread: "pick" });
  expect(windows()).toEqual(["Event sourcing pick of the week"]);

  await click(button("Messages"));
  expect(
    [
      ...chatRoot().querySelectorAll('[data-slot="popover-content"] li button'),
    ].map((each) => each.textContent),
  ).toContain("Event sourcing pick of the week#Jobs");
});

test("with a folder picker, a window's question for its conversation's folder sets the folder picked, says why picking failed, and still takes a typed path", async () => {
  const fetch = server();
  const picked: (string | Error | undefined)[] = [
    undefined,
    new Error("The folder picker is busy."),
    "/Users/me/notes",
  ];
  const pickFolder = vi.fn(async () => {
    const next = picked.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  });
  await render({ pickFolder });
  await writerDirectMessage();
  await deliver([
    "ChannelSystemMessagePosted",
    {
      channelId: DIRECT,
      messageId: "asked",
      content: "Which folder does Writer work in?",
      mentions: [],
      data: { ask: "directory", bots: ["writer"] },
    },
  ]);
  await send("OpenChat", { channel: DIRECT });
  const window = windowOf("Writer");
  const named = (name: string) =>
    [...window.querySelectorAll("button")].find(
      (each) => each.textContent === name,
    ) ?? null;
  const input = () =>
    window.querySelector<HTMLInputElement>('input[aria-label="Folder"]');
  expect(input()).toBeNull();

  await click(named("Choose folder…"));
  await settle();
  expect(pickFolder).toHaveBeenCalledTimes(1);
  expect(payloads(fetch, "stelis.SetThreadDirectory")).toEqual([]);
  expect(window.querySelector('[role="alert"]')).toBeNull();

  await click(named("Choose folder…"));
  await settle();
  expect(window.querySelector('[role="alert"]')?.textContent).toBe(
    "The folder picker is busy.",
  );

  await click(named("Choose folder…"));
  await settle();
  expect(payloads(fetch, "stelis.SetThreadDirectory")).toEqual([
    { channelId: DIRECT, cwd: "/Users/me/notes" },
  ]);
  expect(window.querySelector('[role="alert"]')).toBeNull();

  await click(named("Type a path"));
  expect(named("Type a path")).toBeNull();
  expect(input()).not.toBeNull();
  expect(named("Use folder")?.hasAttribute("disabled")).toBe(true);
});
