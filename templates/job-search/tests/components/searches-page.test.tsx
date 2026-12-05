import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { WorkflowDescription } from "stelisjs/events";
import type { Search } from "../../projections/jobSearch.ts";
import { SearchesPage } from "../../ui/job-search/SearchesPage.tsx";
import { initial, type State } from "../../ui/job-search/state.ts";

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

const part = (
  id: string,
  name: string,
  stage: string,
): WorkflowDescription => ({
  id,
  info: { name },
  stages: [{ workflow: id, stage, bot: "assistant" }],
  nested: [],
});

const parts = [
  part("find-ads", "Find job ads", "FindAds"),
  part("deduplicate", "Deduplicate", "Deduplicate"),
];

const described: Record<string, WorkflowDescription> = {
  search: {
    id: "search",
    info: { name: "Search" },
    stages: parts.flatMap(({ stages }) => stages),
    nested: parts,
  },
};

test("the Searches page lists each search with its criteria", () => {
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
});

test("the Searches page has the row of the searches, whose Start sends RunSearches", async () => {
  render({ page: "searches", described }, <SearchesPage />);

  const row = document.querySelector('[aria-label="Search"]')!;
  expect(row.querySelector('[role="status"]')?.textContent).toBe("Not started");
  await act(async () => named("Start").click());
  await act(async () => named("Run Deduplicate").click());
  expect(sent).toEqual([
    ["RunSearches", {}],
    ["RunSearches", { scenarios: ["deduplicate"] }],
  ]);
});
