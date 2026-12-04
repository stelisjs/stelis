import { act, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { WorkflowStep, WorkflowRun } from "stelisjs/events";
import type {
  ChatConversationProps,
  ChatEntry,
  ChatWork,
} from "stelisjs/react";
import { afterEach, expect, test, vi } from "vitest";
import { ChatClosed, ChatMinimized, ChatOpened } from "../../events/events.ts";
import type { Chat, ScenarioInfo } from "../../events/schema.ts";
import type { Job, Search } from "../../projections/jobSearch.ts";
import { Chats } from "../../ui/job-search/Chats.tsx";
import { JobsPage } from "../../ui/job-search/JobTable.tsx";
import { SearchesPage } from "../../ui/job-search/SearchesPage.tsx";
import {
  initial,
  initialAt,
  reduce,
  type ChatWindow,
  type State,
} from "../../ui/job-search/state.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({ current: {} as State }));
const sent = vi.hoisted(() => [] as [string, unknown][]);
const chat = vi.hoisted(() => ({
  entries: [] as ChatEntry[],
  props: undefined as ChatConversationProps | undefined,
  work: undefined as ChatWork | undefined,
}));

vi.mock("../../ui/job-search/store.ts", () => ({
  useStore: <Selected,>(select: (current: State) => Selected) =>
    select(state.current),
  useCommands: () =>
    new Proxy(
      {},
      {
        get: (_, name: string) =>
          Object.assign(
            (payload: unknown) => {
              sent.push([name, payload]);
            },
            { isInFlight: false },
          ),
      },
    ),
}));

vi.mock("stelisjs/react", async (original) => ({
  ...(await original<object>()),
  useStelisClient: () => ({ send: async () => ({ status: "done" }) }),
  ChatConversation: (props: ChatConversationProps) => {
    chat.props = props;
    const { entries } = chat;
    return (
      <div role="log">
        {entries.length === 0
          ? props.emptyMessage
          : entries.map((entry, index) => (
              <Fragment key={entry.id}>
                {props.renderEntry?.(entry, index, entries)}
              </Fragment>
            ))}
        {chat.work && props.renderStatus?.(chat.work)}
        {props.footer}
      </div>
    );
  },
}));

const scenario = (
  id: string,
  name: string,
  stage: string,
  started: string,
): ScenarioInfo => ({
  id,
  info: { name, description: `${name}.` },
  stages: [{ workflow: id, stage, info: { started } }],
});

const searchScenarios = [
  scenario(
    "find-ads",
    "Find job ads",
    "FindAds",
    "has started looking for job ads",
  ),
  scenario(
    "deduplicate",
    "Deduplicate",
    "Deduplicate",
    "has started checking the new ads for duplicates",
  ),
];

const search = (searchNum: number, fields: Partial<Search> = {}): Search => ({
  searchNum,
  name: `Search ${searchNum}`,
  criteria: "Senior TypeScript, remote in the EU",
  active: true,
  ...fields,
});

const step = (
  workflow: string,
  stage: string,
  fields: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  stepId: stage,
  workflow,
  stage,
  status: "succeeded",
  startedAt: "2026-12-01T10:00:00.000Z",
  lines: [],
  ...fields,
});

const workflow = (
  fields: Partial<WorkflowRun>,
): Record<string, WorkflowRun> => ({
  "run-1": {
    workflowRunId: "run-1",
    channelId: "searches",
    workflow: "search",
    status: "succeeded",
    stages: [],
    input: {},
    steps: [],
    done: [],
    pending: { messages: {}, sessions: {} },
    ...fields,
  },
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  chat.entries = [];
  chat.props = undefined;
  chat.work = undefined;
  document.body.innerHTML = "";
});

const job = (jobNum: number, title: string, company: string): Job => ({
  jobNum,
  title,
  company,
  thread: { channelId: "jobs", threadId: `job-${jobNum}` },
  directory: `${jobNum}`,
  branch: `jobs/${jobNum}`,
  worktree: `/worktrees/${jobNum}`,
});

const SEARCHES_OPEN: ChatWindow[] = [{ chat: "searches", minimized: false }];

function render(
  fields: Partial<State> = {},
  entries: ChatEntry[] = [],
  page: ReactNode = <Chats />,
) {
  state.current = {
    ...initial,
    searchScenarios,
    chats: SEARCHES_OPEN,
    ...fields,
  };
  chat.entries = entries;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(page));
  return container;
}

const renderSearchesChat = (
  fields: Partial<State> = {},
  entries: ChatEntry[] = [],
) =>
  render(fields, entries).querySelector<HTMLElement>(
    '[aria-label="Chat: Searches"]',
  )!;

const fold = (chats: ChatWindow[], ...events: Parameters<typeof reduce>[1][]) =>
  events.reduce((folded, event) => reduce(folded, event), {
    ...initial,
    chats,
  }).chats;

const open = (chat: Chat): ChatWindow => ({ chat, minimized: false });

const minimized = (chat: Chat): ChatWindow => ({ chat, minimized: true });

const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name,
  ) as HTMLElement;

const workflowStatus = () =>
  document.querySelector('[aria-label="Workflow"] [role="status"]')
    ?.textContent;

test("the searches chat shows the top of the searches channel, with the empty message and a workflow that is not started and has no editing", () => {
  const activity = renderSearchesChat({ searches: { 1: search(1) } });

  expect(activity.querySelector("header")?.textContent).toContain(
    "SearchesResearcher and deduplicator",
  );
  expect(chat.props).toMatchObject({
    bot: "researcher",
    channelId: "searches",
  });
  expect(chat.props?.threadId).toBeUndefined();
  expect(activity.textContent).toContain(
    "Tell the researcher what to look for, or press  to run the active searches.",
  );
  expect(workflowStatus()).toBe("Not started");
  expect(named("Edit the workflow")).toBeUndefined();
});

test("▷ sends RunSearches with both scenarios, and Continue with the one that is left", async () => {
  renderSearchesChat({ searches: { 1: search(1) } });

  await act(async () => named("Start").click());
  expect(sent).toContainEqual([
    "RunSearches",
    { scenarios: ["find-ads", "deduplicate"] },
  ]);

  act(() => root?.unmount());
  renderSearchesChat({
    searches: { 1: search(1) },
    workflows: workflow({
      status: "failed",
      done: ["find-ads"],
      steps: [
        step("find-ads", "FindAds"),
        step("deduplicate", "Deduplicate", { status: "failed" }),
      ],
    }),
  });

  expect(workflowStatus()).toBe("Deduplicate failed");
  await act(async () => named("Continue").click());
  expect(sent).toContainEqual(["RunSearches", { scenarios: ["deduplicate"] }]);
});

test("while the searches run, the chat reads @researcher has started looking for job ads above @researcher: claude session in progress…, and Stop sends StopSearches", async () => {
  chat.work = { bot: "researcher", runId: "run-1" };
  const activity = renderSearchesChat(
    {
      searches: { 1: search(1) },
      workflows: workflow({
        status: "running",
        steps: [
          step("find-ads", "FindAds", {
            stepId: "start",
            status: "running",
            bot: "researcher",
            runId: "run-1",
          }),
        ],
      }),
    },
    [
      {
        id: "start",
        from: "system",
        text: "@researcher run the active searches",
        data: { workflow: "find-ads", stage: "FindAds", status: "started" },
      },
    ],
  );

  const [start, thinking] = activity.querySelectorAll('[role="log"] > p');
  expect(start?.textContent).toBe(
    "@researcher has started looking for job ads",
  );
  expect(start?.querySelector(".shimmer")).toBeNull();
  expect(start?.querySelector("a")).toBeNull();
  expect(thinking?.textContent).toBe(
    "@researcher: claude session in progress…",
  );
  expect(thinking?.querySelector("a")?.getAttribute("href")).toBe(
    "/sessions/run-1",
  );
  expect(
    [
      ...activity.querySelectorAll(
        '#workflow-breakdown > li [role="img"][aria-label]',
      ),
    ].map((each) => each.getAttribute("aria-label")),
  ).toEqual(["Running", "Not run"]);

  await act(async () => named("Stop").click());
  expect(sent).toContainEqual(["StopSearches", undefined]);
});

test("the Searches page lists each search with its criteria, and Chat opens the searches chat", async () => {
  const searches = { 1: search(1), 2: search(2, { criteria: "Rust, Berlin" }) };
  render({ page: "searches", searches }, [], <SearchesPage />);

  expect(
    [...document.querySelectorAll('[aria-label="Searches"] > li')].map(
      (each) => each.textContent,
    ),
  ).toEqual([
    "Search 1 #1Senior TypeScript, remote in the EU",
    "Search 2 #2Rust, Berlin",
  ]);
  expect(named("Run now")).toBeUndefined();
  await act(async () => named("Chat").click());
  expect(sent).toContainEqual(["OpenChat", { chat: "searches" }]);
});

test("Chat on the Jobs page opens the searches chat", async () => {
  render({}, [], <JobsPage />);

  await act(async () => named("Chat").click());
  expect(sent).toContainEqual(["OpenChat", { chat: "searches" }]);
});

test("an open chat shows its job and company in the header, whose − and × send MinimizeChat and CloseChat", async () => {
  render({
    jobs: { 7: job(7, "Staff engineer", "Globex Corp") },
    chats: [open(7)],
  });

  const window = document.querySelector('[aria-label="Chat: Staff engineer"]')!;
  expect(window.querySelector("header")?.textContent).toContain(
    "GCStaff engineerGlobex Corp",
  );
  await act(async () => named("Minimize chat").click());
  await act(async () => named("Close chat").click());
  expect(sent).toEqual([
    ["MinimizeChat", { chat: 7 }],
    ["CloseChat", { chat: 7 }],
  ]);
});

test("open chats sit side by side in the order they were opened, and minimized ones are bubbles above Messages with two of their bots' faces, all bots named on hover, that reopen or close", async () => {
  render({
    jobs: {
      7: job(7, "Staff engineer", "Globex"),
      8: job(8, "Platform engineer", "Initech"),
    },
    chats: [open(8), minimized(7), open("searches")],
  });

  expect(
    [...document.querySelectorAll('section[aria-label^="Chat: "]')].map(
      (each) => each.getAttribute("aria-label"),
    ),
  ).toEqual(["Chat: Platform engineer", "Chat: Searches"]);
  expect(
    [...document.querySelectorAll("button")]
      .map((each) => each.getAttribute("aria-label"))
      .filter((label) => /^(Open chat|Close chat:|Messages)/.test(label ?? "")),
  ).toEqual([
    "Open chat: Staff engineer",
    "Close chat: Staff engineer",
    "Messages",
  ]);

  const bubble = named("Open chat: Staff engineer");
  expect(bubble.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  await act(async () => bubble.focus());
  expect(
    document.querySelector('[data-slot="tooltip-content"]')?.textContent,
  ).toBe("Staff engineerJob researcher, CV tailor, and Application writer");

  await act(async () => bubble.click());
  await act(async () => named("Close chat: Staff engineer").click());
  expect(sent).toEqual([
    ["OpenChat", { chat: 7 }],
    ["CloseChat", { chat: 7 }],
  ]);
});

test("Messages lists the searches and every job with a thread, newest first, each with two of its bots' faces, and opens the one picked", async () => {
  render({
    jobs: {
      7: job(7, "Staff engineer", "Globex"),
      8: job(8, "Platform engineer", "Initech"),
    },
    chats: [],
  });

  await act(async () => named("Messages").click());
  const items = [...document.querySelectorAll("li > button")];
  expect(items.map((each) => each.textContent)).toEqual([
    "SearchesResearcher and deduplicator",
    "Platform engineerInitech",
    "Staff engineerGlobex",
  ]);
  expect(
    items.map((each) => each.querySelectorAll('[aria-hidden="true"]').length),
  ).toEqual([2, 2, 2]);
  await act(async () => (items[2] as HTMLElement).click());
  expect(sent).toEqual([["OpenChat", { chat: 7 }]]);
});

test("opening a chat puts it last and open, and minimizes the oldest open chat when three are already open", () => {
  expect(fold([open(1), minimized(2)], ChatOpened.create({ chat: 2 }))).toEqual(
    [open(1), open(2)],
  );
  expect(
    fold(
      [open(1), minimized(2), open(3), open("searches")],
      ChatOpened.create({ chat: 4 }),
    ),
  ).toEqual([minimized(1), minimized(2), open(3), open("searches"), open(4)]);
});

test("minimizing keeps a chat in its place and closing removes it", () => {
  expect(
    fold(
      [open(1), open(2), open(3)],
      ChatMinimized.create({ chat: 2 }),
      ChatClosed.create({ chat: 3 }),
    ),
  ).toEqual([open(1), minimized(2)]);
});

test("a page loaded on the Jobs page starts with the searches chat minimized, and any other page with no chats", () => {
  expect(initialAt({ page: "jobs" }).chats).toEqual([minimized("searches")]);
  expect(initialAt({ page: "job", jobNum: 3 }).chats).toEqual([]);
  expect(initialAt({ page: "searches" }).chats).toEqual([]);
});
