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
import { pageBridge } from "../../shared/page-bridge.js";
import type { ChatStart } from "../chat-workflows.js";
import { Chat, StelisProvider } from "../index.js";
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
      case "stelis.StartWorkflow":
      case "stelis.StopWorkflow":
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

const openJob = {
  id: "open-job",
  info: { name: "Start application" },
  needsInput: true,
  stages: [
    { workflow: "open-job", stage: "AddJobWorktree" },
    { workflow: "open-job", stage: "OpenJobThread" },
  ],
  nested: [],
};

async function render(start?: ChatStart) {
  position = 0;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <app.StoreProvider>
        <Chat
          dynamicBots
          launcher="dock"
          {...(start === undefined ? {} : { start })}
        />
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
        workflows: [openJob],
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

test("the start card reads like a message, starts its workflow with its input, then shows the run until it fails and offers Try again", async () => {
  const fetch = server();
  await render({
    channelId: "jobs",
    workflow: "open-job",
    input: { jobNum: 2 },
    text: "**Job #2: Platform engineer** at Initech",
    label: "Start application",
  });
  await send("OpenChat", { channel: "jobs" });
  const card = () =>
    windowOf("Jobs").querySelector<HTMLElement>(".stelis-chat-start")!;

  expect(card().textContent).toBe(
    "Job #2: Platform engineer at InitechStart application",
  );
  expect(card().querySelector("strong")?.textContent).toBe(
    "Job #2: Platform engineer",
  );
  await click(
    [...card().querySelectorAll("button")].find(
      (each) => each.textContent === "Start application",
    ) ?? null,
  );
  expect(payloads(fetch, "stelis.StartWorkflow").at(-1)).toEqual({
    channelId: "jobs",
    workflow: "open-job",
    input: { jobNum: 2 },
  });

  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-1",
        channelId: "jobs",
        workflow: "open-job",
        stages: openJob.stages,
        input: { jobNum: 2 },
      },
    ],
    [
      "StageStarted",
      {
        workflowRunId: "run-1",
        workflow: "open-job",
        stage: "AddJobWorktree",
        stepId: "s1",
      },
    ],
  );
  expect(card().querySelector('[role="status"]')?.textContent).toBe(
    "Add job worktree",
  );
  await click(
    [...card().querySelectorAll("button")].find(
      (each) => each.textContent === "Stop",
    ) ?? null,
  );
  expect(payloads(fetch, "stelis.StopWorkflow")).toEqual([
    { workflowRunId: "run-1" },
  ]);

  await deliver(
    [
      "StageEnded",
      {
        workflowRunId: "run-1",
        workflow: "open-job",
        stage: "AddJobWorktree",
        stepId: "s1",
        status: "failed",
        reason: "The worktree already exists.",
      },
    ],
    [
      "WorkflowEnded",
      { workflowRunId: "run-1", workflow: "open-job", status: "failed" },
    ],
  );
  expect(card().querySelector('[role="status"]')?.textContent).toBe(
    "Add job worktree failed: The worktree already exists.",
  );
  expect(
    [...card().querySelectorAll("button")].map((each) => each.textContent),
  ).toEqual(["Try again"]);
});

test("the start card stays out of threads and of other channels", async () => {
  server();
  await render({
    channelId: "jobs",
    workflow: "open-job",
    input: { jobNum: 2 },
    text: "Job #2",
  });
  await send("OpenChat", { channel: "searches" });
  await send("OpenChat", { channel: "jobs", thread: "job-1" });
  expect(chatRoot().querySelector(".stelis-chat-start")).toBeNull();
});
