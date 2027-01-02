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
import { Chat, StelisProvider, useChats } from "../index.js";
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
            { id: "scout", name: "Researcher" },
            { id: "critic", name: "Reviewer" },
          ],
        });
      case "stelis.StopWorkflow":
        return done({ stopped: true });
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

const slot = { workflowRunId: "run", workflow: "review", key: "run" };
const command = "stelis.WorkInThread";
const part = (
  id: string,
  requires: string[],
  step: string,
  name: string,
  bot: string,
) => ({
  id,
  requires,
  info: { step, name, bot, harness: "Claude Code", uses: "Fable · high" },
});
const parts = [
  part("1", [], "Find sources", "Find sources", "scout"),
  part("2.1", ["1"], "Review", "The top paper", "critic"),
  part("2.2", ["1"], "Review", "The second paper", "critic"),
  part("3", ["2.1", "2.2"], "Report", "Report", "lead"),
];

const history = [
  envelope(1, "stelis.ChannelOpened", {
    channelId: "lead-dm",
    name: "Lead",
    bots: [{ bot: "lead", notify: "all" }],
    direct: true,
  }),
  envelope(2, "stelis.WorkflowStarted", {
    ...slot,
    title: "Review main.tex",
    parts,
    stages: parts.map(({ id, info }) => ({
      part: id,
      stage: info.name,
      command,
    })),
    input: {},
  }),
];

let at = 2;
const opens = (id: string, bot: string, name: string) => [
  envelope(++at, "stelis.ChannelOpened", {
    channelId: `t-${id}`,
    name,
    bots: [{ bot, notify: "all" }],
    thread: {
      from: "lead-dm",
      by: "lead",
      step: { workflowRunId: "run", bot },
    },
  }),
  envelope(++at, "stelis.StageStarted", {
    ...slot,
    part: id,
    stage: name,
    stepId: `t-${id}`,
    command,
    bot,
  }),
  envelope(++at, "stelis.RunStarted", {
    runId: `s-${id}`,
    runType: BOT_SESSION_RUN_TYPE,
    tags: { bot, channelId: `t-${id}` },
  }),
];
const ends = (id: string, stage: string, message: string) =>
  envelope(++at, "stelis.StageEnded", {
    ...slot,
    part: id,
    stage,
    stepId: `t-${id}`,
    status: "succeeded",
    message,
  });

function Page() {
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
    />
  );
}

async function render() {
  at = 2;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Page />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      ...history,
      ...opens("1", "scout", "Find sources"),
      ends("1", "Find sources", "**Ranked 14 papers.**\n\nThe list."),
      ...opens("2.1", "critic", "The top paper"),
      ...opens("2.2", "critic", "The second paper"),
      ends("2.1", "The top paper", "Two passages flagged."),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  return chatRoot();
}

const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/g, " ").trim();

test("a run is one line in the conversation and one row in the list, and its threads are not in the list", async () => {
  const root = await render();

  const notes = [...root.querySelectorAll(".stelis-chat-thread-note")];
  expect(notes.map(text)).toEqual([
    "Review main.texStep 2 of 3Review: 1 of 2 done",
  ]);
  const rows = [...root.querySelectorAll(".stelis-chat-thread-row")];
  expect(
    rows.map((row) => text(row.querySelector(".stelis-chat-bot-summary"))),
  ).toEqual(["Review main.texStep 2 of 3 · Review: 1 of 2 done"]);
  expect(
    [...notes[0]!.querySelectorAll(".stelis-chat-run-progress > span")].map(
      (segment) => segment.getAttribute("data-state"),
    ),
  ).toEqual(["done", "running", null]);
});

test("the run opens from its line, with its steps and where each of their threads stands", async () => {
  const root = await render();

  await click(root.querySelector(".stelis-chat-run-note"));

  const steps = [...root.querySelectorAll(".stelis-chat-run-step")];
  expect(
    steps.map((step) => [
      text(step.querySelector("strong")),
      text(step.querySelector(".stelis-chat-run-said")),
      text(step.querySelector(".stelis-chat-run-bot")),
    ]),
  ).toEqual([
    ["1. Find sources", "Ranked 14 papers.", "Researcher"],
    ["2. Review", "1 of 2 done", "Reviewer"],
    ["3. Report", "Starts after Review", "Lead"],
  ]);
  expect(
    [...steps[1]!.querySelectorAll(".stelis-chat-run-work")].map((work) => [
      text(work.querySelector(".stelis-chat-run-name")),
      text(work.querySelector(".stelis-chat-run-uses")),
      text(work.querySelector(".stelis-chat-run-said")),
    ]),
  ).toEqual([
    ["The top paper", "Fable · high", "Two passages flagged."],
    ["The second paper", "Fable · high", "Working"],
  ]);
});

test("a step's thread opens from the run, and goes back to it", async () => {
  const root = await render();
  await click(root.querySelector(".stelis-chat-run-note"));

  await click(root.querySelector(".stelis-chat-run-work"));

  const heading = () =>
    text(root.querySelector(".stelis-chat-thread-heading > strong"));
  expect(heading()).toBe("The top paper");
  await click(root.querySelector(".stelis-chat-back"));
  expect(heading()).toBe("Review main.tex");
});

test("a bot that waits for the user makes its run need them", async () => {
  const root = await render();

  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(++at, "stelis.SendBotReply", {
        channelId: "t-2.2",
        runId: "s-2.2",
        content: "Which version?",
      }),
      envelope(++at, "stelis.RunSucceeded", { runId: "s-2.2", data: {} }),
    );
  });
  await settle();

  expect(
    text(root.querySelector(".stelis-chat-run-note .stelis-chat-thread-state")),
  ).toBe("Needs you");
});

test("the run's menu stops it", async () => {
  const root = await render();
  await click(root.querySelector(".stelis-chat-run-note"));

  await click(root.querySelector('[aria-label="Workflow options"]'));
  await click(root.querySelector('[role="menuitem"]'));

  expect(payloads(fetch, "stelis.StopWorkflow")).toEqual([
    { workflowRunId: "run" },
  ]);
});
