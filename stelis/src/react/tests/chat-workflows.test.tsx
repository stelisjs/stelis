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
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { Chat, StelisProvider } from "../index.js";
import {
  done,
  json,
  payloads,
  rejected,
  systemRequest,
} from "./system-fetch.js";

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

const findAds = {
  id: "find-ads",
  info: { name: "Find job ads" },
  stages: [{ workflow: "find-ads", stage: "FindAds", bot: "researcher" }],
  nested: [],
};
const deduplicate = {
  id: "deduplicate",
  stages: [
    { workflow: "deduplicate", stage: "Deduplicate", bot: "deduplicator" },
  ],
  nested: [],
};
const search = {
  id: "search",
  info: { name: "Search" },
  stages: [...findAds.stages, ...deduplicate.stages],
  nested: [findAds, deduplicate],
};
const job = {
  id: "job",
  needsInput: true,
  stages: [
    { workflow: "job", stage: "Research", bot: "researcher" },
    { workflow: "job", stage: "Compile" },
  ],
  nested: [],
};

function server(start: () => Response = () => done()) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListBots":
        return json({ bots: [{ id: "researcher", name: "researcher" }] });
      case "stelis.ListDynamicBotTemplates":
        return json({ templates: [] });
      case "stelis.StartWorkflow":
        return start();
      case "stelis.StopWorkflow":
        return done({ stopped: true });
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

async function render(workflows: object[] = [search, job]) {
  position = 0;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await deliver(
    [
      "ChannelOpened",
      {
        channelId: "jobs",
        name: "Jobs",
        bots: [{ bot: "researcher", notify: "mentions" }],
        workflows,
      },
    ],
    [
      "ChannelMessageReceived",
      {
        channelId: "jobs",
        messageId: "job-1",
        content: "Job #1",
        mentions: [],
      },
    ],
  );
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-bot-row")].find(
      (row) => row.querySelector("strong")?.textContent === "Jobs",
    ) ?? null,
  );
}

const bars = (within: ParentNode = chatRoot()) =>
  [...within.querySelectorAll(".stelis-chat-workflow")].map((row) => ({
    name: row.querySelector("strong")?.textContent,
    status: row.querySelector('[role="status"]')?.textContent,
    button: [...row.querySelectorAll("[data-slot=button]")]
      .at(-1)
      ?.getAttribute("aria-label"),
  }));
const thread = () => chatRoot().querySelector(".stelis-chat-thread")!;
const button = (label: string, within: ParentNode = chatRoot()) =>
  within.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const parts = () =>
  [
    ...chatRoot().querySelectorAll(
      '.stelis-chat-workflow ol[aria-label$=": stages"] > li',
    ),
  ].map((part) => [
    part.querySelector("span + span")?.textContent,
    part.querySelector('[role="img"]')?.getAttribute("aria-label") ??
      part.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") ??
      part.querySelector("div")?.lastElementChild?.textContent,
  ]);
const toggle = () =>
  chatRoot().querySelector<HTMLElement>(
    ".stelis-chat-workflow button[aria-expanded]",
  );

const inChannel = { channelId: "jobs" };
const started = (stage: object, workflowRunId = "run-1") =>
  ["StageStarted", { workflowRunId, ...stage }] as [string, object];
const ended = (stage: object, workflowRunId = "run-1") =>
  ["StageEnded", { workflowRunId, ...stage }] as [string, object];

test("a channel starts its workflows that take no input, and a thread shows only the workflow that ran in it", async () => {
  const fetch = server();
  await render();

  expect(bars()).toEqual([
    { name: "Search", status: "Not started", button: "Start Search" },
  ]);
  await click(button("Start Search"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    { channelId: "jobs", workflow: "search", input: {} },
  ]);

  await click(button("Reply in thread"));
  expect(bars(thread())).toEqual([]);

  const inThread = { channelId: "jobs", threadId: "job-1" };
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-1",
        ...inThread,
        workflow: "job",
        stages: job.stages,
        input: { jobNum: 1 },
      },
    ],
    started({ workflow: "job", stage: "Research", stepId: "s1" }),
    ended({
      workflow: "job",
      stage: "Research",
      stepId: "s1",
      status: "failed",
    }),
    [
      "WorkflowEnded",
      { workflowRunId: "run-1", workflow: "job", status: "failed" },
    ],
  );
  expect(bars(thread())).toEqual([
    { name: "job", status: "Research failed", button: "Start again job" },
  ]);
  await click(button("Start again job", thread()));
  expect(payloads(fetch, "stelis.StartWorkflow").at(-1)).toEqual({
    ...inThread,
    workflow: "job",
    input: { jobNum: 1 },
  });
});

test("shows each part as the workflow runs, stops it, and continues with the nested workflows left", async () => {
  const fetch = server();
  await render();
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-1",
        ...inChannel,
        workflow: "search",
        stages: search.stages,
        input: {},
      },
    ],
    started({ workflow: "find-ads", stage: "FindAds", stepId: "s1" }),
  );

  expect(bars()).toEqual([
    { name: "Search", status: undefined, button: "Stop Search" },
  ]);
  await click(toggle());
  expect(parts()).toEqual([
    ["Find job ads", "Running"],
    ["deduplicate", "Not run"],
  ]);
  await click(button("Stop Search"));
  expect(payloads(fetch, "stelis.StopWorkflow")).toEqual([
    { workflowRunId: "run-1" },
  ]);

  await deliver(
    ended({
      workflow: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      status: "succeeded",
    }),
    started({ workflow: "deduplicate", stage: "Deduplicate", stepId: "s2" }),
    ended({
      workflow: "deduplicate",
      stage: "Deduplicate",
      stepId: "s2",
      status: "failed",
      stopped: true,
    }),
    [
      "WorkflowEnded",
      {
        workflowRunId: "run-1",
        workflow: "search",
        status: "failed",
        stopped: true,
      },
    ],
  );
  expect(parts()).toEqual([
    ["Find job ads", "Done"],
    ["deduplicate", "Not run"],
  ]);
  expect(bars()).toEqual([
    {
      name: "Search",
      status: "deduplicate stopped",
      button: "Continue Search",
    },
  ]);
  await click(button("Continue Search"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    { ...inChannel, workflow: "search", input: {}, only: ["deduplicate"] },
  ]);
});

test("a bot stage whose session ended without finishing it waits for a reply until the bot's next session starts", async () => {
  server();
  await render();
  const session = (runId: string) =>
    [
      "RunStarted",
      {
        runId,
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "researcher", channelId: "jobs" },
      },
    ] as [string, object];
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-1",
        ...inChannel,
        workflow: "search",
        stages: search.stages,
        input: {},
      },
    ],
    started({
      workflow: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      bot: "researcher",
    }),
    session("session-1"),
    ["RunSucceeded", { runId: "session-1", data: { exitCode: 0 } }],
  );
  await click(toggle());

  expect(bars()).toEqual([
    { name: "Search", status: "Waiting for your reply", button: "Stop Search" },
  ]);
  expect(parts()).toEqual([
    ["Find job ads", "Waiting for your reply"],
    ["deduplicate", "Not run"],
  ]);

  await deliver(session("session-2"));
  expect(bars()).toEqual([
    { name: "Search", status: undefined, button: "Stop Search" },
  ]);
  expect(parts()).toEqual([
    ["Find job ads", "Running"],
    ["deduplicate", "Not run"],
  ]);
});

test("reads how many parts are done, Done once all are, and starts only the parts left ticked", async () => {
  const fetch = server();
  await render();
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-1",
        ...inChannel,
        workflow: "search",
        stages: search.stages,
        input: {},
      },
    ],
    started({ workflow: "find-ads", stage: "FindAds", stepId: "s1" }),
    ended({
      workflow: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      status: "succeeded",
    }),
    [
      "WorkflowEnded",
      { workflowRunId: "run-1", workflow: "search", status: "failed" },
    ],
  );
  expect(bars()[0]?.status).toBe("1 of 2 done");

  await click(button("Edit the workflow"));
  expect(parts()).toEqual([
    ["Find job ads", "true"],
    ["deduplicate", "true"],
  ]);
  expect(button("Continue Search")?.hasAttribute("disabled")).toBe(true);
  await click(chatRoot().querySelector('[aria-label="Run deduplicate"]'));
  await click(button("Done editing the workflow"));
  expect(parts()).toEqual([
    ["Find job ads", "Done"],
    ["deduplicate", "skipped"],
  ]);
  await click(button("Start again Search"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    { ...inChannel, workflow: "search", input: {}, only: ["find-ads"] },
  ]);

  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-2",
        ...inChannel,
        workflow: "search",
        stages: deduplicate.stages,
        input: {},
      },
    ],
    started(
      { workflow: "deduplicate", stage: "Deduplicate", stepId: "s2" },
      "run-2",
    ),
    ended(
      {
        workflow: "deduplicate",
        stage: "Deduplicate",
        stepId: "s2",
        status: "succeeded",
      },
      "run-2",
    ),
    [
      "WorkflowEnded",
      { workflowRunId: "run-2", workflow: "search", status: "succeeded" },
    ],
  );
  expect(bars()[0]?.status).toBe("Done");
});

test("shows why a start was refused, and no bar in a channel without workflows", async () => {
  server(() => rejected("There is no active search."));
  await render([search]);

  await click(button("Start Search"));
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "There is no active search.",
  );

  await deliver([
    "ChannelOpened",
    {
      channelId: "jobs",
      name: "Jobs",
      bots: [{ bot: "researcher", notify: "mentions" }],
    },
  ]);
  expect(chatRoot().querySelector(".stelis-chat-workflows")).toBeNull();
});
