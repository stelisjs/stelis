import { act, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { WorkflowStep, WorkflowRun } from "stelisjs/events";
import type {
  ChatConversationProps,
  ChatEntry,
  ChatWork,
} from "stelisjs/react";
import { afterEach, expect, test, vi } from "vitest";
import type { ScenarioInfo } from "../../events/schema.ts";
import type { Search } from "../../projections/jobSearch.ts";
import { JobsPage } from "../../ui/job-search/JobTable.tsx";
import { SearchesPage } from "../../ui/job-search/SearchesPage.tsx";
import { initial, type State } from "../../ui/job-search/state.ts";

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

function renderPage(
  fields: Partial<State> = {},
  entries: ChatEntry[] = [],
  page: ReactNode = <JobsPage />,
): HTMLElement {
  state.current = { ...initial, searchScenarios, ...fields };
  chat.entries = entries;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(page));
  return container.querySelector('[aria-label="Activity"]')!;
}

const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name,
  ) as HTMLElement;

const workflowStatus = () =>
  document.querySelector('[aria-label="Workflow"] [role="status"]')
    ?.textContent;

test("the Activity panel of the Jobs page shows the top of the searches channel, with the empty message and a workflow that is not started and has no editing", () => {
  const activity = renderPage({ searches: { 1: search(1) } });

  expect(activity.querySelector("h3")?.textContent).toBe("Activity");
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
  renderPage({ searches: { 1: search(1) } });

  await act(async () => named("Start").click());
  expect(sent).toContainEqual([
    "RunSearches",
    { scenarios: ["find-ads", "deduplicate"] },
  ]);

  act(() => root?.unmount());
  renderPage({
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

test("while the searches run, the panel reads @researcher has started looking for job ads above @researcher: claude session in progress…, and Stop sends StopSearches", async () => {
  chat.work = { bot: "researcher", runId: "run-1" };
  const activity = renderPage(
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

test("the Searches page lists each search with its criteria beside the same Activity panel, with or without a selected search", () => {
  const searches = { 1: search(1), 2: search(2, { criteria: "Rust, Berlin" }) };
  const activity = renderPage(
    { page: "searches", searches },
    [],
    <SearchesPage />,
  );

  expect(
    [...document.querySelectorAll('[aria-label="Searches"] > li')].map(
      (each) => each.textContent,
    ),
  ).toEqual([
    "Search 1 #1Senior TypeScript, remote in the EU",
    "Search 2 #2Rust, Berlin",
  ]);
  expect(named("Run now")).toBeUndefined();
  expect(activity).not.toBeNull();
  expect(chat.props).toMatchObject({ channelId: "searches" });
  expect(workflowStatus()).toBe("Not started");

  act(() => root?.unmount());
  expect(
    renderPage(
      { page: "searches", searchNum: 2, searches },
      [],
      <SearchesPage />,
    ),
  ).not.toBeNull();
});
