import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { JobAd } from "../../events/schema.ts";
import type { Job, Search } from "../../projections/jobSearch.ts";
import { JobsPage } from "../../ui/job-search/JobTable.tsx";
import { SearchesPage } from "../../ui/job-search/SearchesPage.tsx";
import { initial, type State } from "../../ui/job-search/state.ts";
import { startOf } from "../../ui/job-search/view.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({ current: {} as State }));
const sent = vi.hoisted(() => [] as [string, unknown][]);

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

const search = (searchNum: number, fields: Partial<Search> = {}): Search => ({
  searchNum,
  name: `Search ${searchNum}`,
  criteria: "Senior TypeScript, remote in the EU",
  active: true,
  ...fields,
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  document.body.innerHTML = "";
});

function render(fields: Partial<State>, page: ReactNode) {
  state.current = { ...initial, ...fields };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(page));
  return container;
}

const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name,
  ) as HTMLElement;

test("the Searches page lists each search with its criteria, and Chat opens the searches channel", async () => {
  const searches = { 1: search(1), 2: search(2, { criteria: "Rust, Berlin" }) };
  render({ page: "searches", searches }, <SearchesPage />);

  expect(
    [...document.querySelectorAll('[aria-label="Searches"] > li')].map(
      (each) => each.textContent,
    ),
  ).toEqual([
    "Search 1 #1Senior TypeScript, remote in the EU",
    "Search 2 #2Rust, Berlin",
  ]);
  await act(async () => named("Chat").click());
  expect(sent).toContainEqual(["OpenChat", { channel: "searches" }]);
});

test("Chat on the Jobs page opens the searches channel", async () => {
  render({}, <JobsPage />);

  await act(async () => named("Chat").click());
  expect(sent).toContainEqual(["OpenChat", { channel: "searches" }]);
});

const ad = { jobNum: 7, title: "Staff engineer", company: "Globex" } as JobAd;

const threaded: Job = {
  jobNum: 7,
  title: "Staff engineer",
  company: "Globex",
  workspace: {
    directory: "7-globex-staff-engineer",
    branch: "jobs/7-globex-staff-engineer",
    worktree: "/worktrees/7-globex-staff-engineer",
  },
  thread: { channelId: "jobs", threadId: "job-7" },
};

test("the page of a job without a thread offers to start its application in the jobs channel", () => {
  expect(
    startOf({ ...initial, page: "job", jobNum: 7, ads: { 7: ad } }),
  ).toEqual({
    channelId: "jobs",
    workflow: "open-job",
    input: { jobNum: 7 },
    text: "**Job #7: Staff engineer** at Globex\n\nStart the application to give the job its own thread, where the bots research the company, tailor your CV and answer the application form.",
    label: "Start application",
  });
});

test("no application is offered once the job has a thread, before its ad loads, or on any other page", () => {
  const job = { ...initial, page: "job", jobNum: 7, ads: { 7: ad } } as const;
  expect(startOf({ ...job, jobs: { 7: threaded } })).toBeUndefined();
  expect(startOf({ ...job, ads: {} })).toBeUndefined();
  expect(startOf({ ...job, page: "jobs" })).toBeUndefined();
});
