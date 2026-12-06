import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import {
  RunAgentSession,
  type WorkflowRun,
  type WorkflowRuns,
} from "stelisjs/events";
import type { JobAdRow } from "../../events/schema.ts";
import { JobTable } from "../../ui/job-search/JobTable.tsx";
import { initial, initialView } from "../../ui/job-search/state.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const row = (
  jobNum: number,
  title: string,
  company: string,
  fields: Partial<JobAdRow> = {},
): JobAdRow => ({
  jobNum,
  url: `https://jobs.example.com/${jobNum}`,
  title,
  company,
  location: "Zagreb",
  country: "HR",
  remote: "remote",
  seniority: "senior",
  employment: "full-time",
  experience: 5,
  stack: ["TypeScript", "Node.js"],
  salary: { min: 70000, max: 85000, currency: "EUR", period: "year" },
  source: "LinkedIn",
  summary: `What job #${jobNum} is.`,
  foundAt: "2026-11-25T10:00:00.000Z",
  status: "new",
  ...fields,
});

const state = vi.hoisted(() => ({
  view: {} as typeof initialView,
  listed: {
    rows: [] as JobAdRow[],
    total: 0,
    facets: {
      status: {} as Record<string, number>,
      remote: {} as Record<string, number>,
      country: {} as Record<string, number>,
      seniority: {} as Record<string, number>,
      experience: {} as Record<string, number>,
      source: {} as Record<string, number>,
    },
  },
  hiddenColumns: [] as string[],
  workflows: {} as WorkflowRuns,
}));

const sent = vi.hoisted(() => [] as [string, unknown][]);

vi.mock("../../ui/job-search/store.ts", () => ({
  useStore: <Selected,>(select: (current: typeof state) => Selected) =>
    select(state),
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

let root: Root | undefined;

afterEach(() => {
  state.workflows = {};
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  document.body.innerHTML = "";
});

function renderTable(
  rows = [
    row(3, "Staff engineer", "Globex"),
    row(2, "Senior engineer", "Acme"),
  ],
): HTMLElement {
  state.view = { ...initialView, pageSize: 2 };
  state.hiddenColumns = initial.hiddenColumns;
  state.listed = {
    rows,
    total: 5,
    facets: {
      status: { new: 4, shortlisted: 1 },
      remote: { remote: 3, hybrid: 2 },
      country: { HR: 3, DE: 2 },
      seniority: { senior: 4, staff: 1 },
      experience: { 5: 3, 10: 1, 3: 1 },
      source: { LinkedIn: 4, Indeed: 1 },
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<JobTable />));
  return container;
}

const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (button) => button.getAttribute("aria-label") === name,
  )!;

const adRows = (container: HTMLElement) => [
  ...container.querySelectorAll("tbody tr"),
];

const cellsOf = (each: Element) =>
  [...each.querySelectorAll("td")].map((cell) => cell.textContent);

test("the table shows one row of columns per job ad and the page count of all of them", () => {
  const container = renderTable();

  const rows = adRows(container).map((each) => cellsOf(each).slice(0, 2));
  expect(rows).toEqual([
    ["Staff engineer", "Globex"],
    ["Senior engineer", "Acme"],
  ]);
  expect(container.textContent).not.toContain("What job #2 is.");
  expect(container.textContent).toContain("5 job ads");
  expect(container.querySelector('[aria-label="Page"]')?.textContent).toBe(
    "Page 1 of 3",
  );
});

test("a click on a row opens its job, and a click on next goes to the next page", () => {
  const container = renderTable();

  act(() => (container.querySelector("tbody tr") as HTMLElement).click());
  act(() => buttonNamed("Go to next page").click());
  expect(sent).toEqual([
    ["OpenJob", { jobNum: 3 }],
    ["ChangeJobAdsView", { ...state.view, page: 1 }],
  ]);
});

test("a faceted filter shows the count of each value", async () => {
  renderTable();

  await act(async () => buttonNamed("Status filter").click());
  const options = [
    ...document.querySelectorAll('[data-slot="faceted-item"]'),
  ].map((item) => item.textContent);
  expect(options).toEqual(["New4", "Shortlisted1", "Applied0", "Dismissed0"]);
});

test("a row shows the country's name, the seniority label, the years of experience, the stack badges and the formatted salary", () => {
  const container = renderTable();

  const [first] = adRows(container);
  expect(cellsOf(first!)).toEqual([
    "Staff engineer",
    "Globex",
    "Zagreb",
    "Croatia",
    "Remote",
    "Senior",
    "5+ years",
    "TypeScriptNode.js",
    "€70k to €85k",
    "",
    "",
    expect.any(String),
    "New",
  ]);
  expect(
    [...first!.querySelectorAll('[data-slot="badge"]')].map(
      (badge) => badge.textContent,
    ),
  ).toEqual(["TypeScript", "Node.js", "New"]);
});

test("the Country filter sends ChangeJobAdsView with the chosen codes", async () => {
  renderTable();

  await act(async () => buttonNamed("Country filter").click());
  const items = [...document.querySelectorAll('[data-slot="faceted-item"]')];
  expect(items.map((item) => item.textContent)).toEqual([
    "Croatia3",
    "Germany2",
  ]);
  await act(async () => (items[1] as HTMLElement).click());
  expect(sent).toEqual([
    ["ChangeJobAdsView", { ...state.view, page: 0, country: ["DE"] }],
  ]);
});

test("an estimated salary starts with ~", () => {
  const container = renderTable([
    row(4, "Platform engineer", "Initech", {
      salary: { min: 500, currency: "GBP", period: "day", estimated: true },
    }),
    row(5, "Backend engineer", "Umbrella", {
      salary: { max: 85000, currency: "EUR", period: "year", estimated: true },
    }),
  ]);

  expect(adRows(container).map((each) => cellsOf(each)[8])).toEqual([
    "~from £500 a day",
    "~up to €85k",
  ]);
});

test("a company posted by a recruiter shows via the recruiter, and a recruiter posting as itself shows recruiter", () => {
  const container = renderTable([
    row(4, "Platform engineer", "Initech", { recruiter: "Hays" }),
    row(5, "Backend engineer", "Hays", { recruiter: "Hays" }),
  ]);

  expect(adRows(container).map((each) => cellsOf(each)[1])).toEqual([
    "Initech via Hays",
    "Hays recruiter",
  ]);
});

test("the Experience filter lists the years in order and sends ChangeJobAdsView with the chosen numbers", async () => {
  renderTable();

  await act(async () => buttonNamed("Experience filter").click());
  const items = [...document.querySelectorAll('[data-slot="faceted-item"]')];
  expect(items.map((item) => item.textContent)).toEqual([
    "3+ years1",
    "5+ years3",
    "10+ years1",
  ]);
  await act(async () => (items[1] as HTMLElement).click());
  expect(sent).toEqual([
    ["ChangeJobAdsView", { ...state.view, page: 0, experience: [5] }],
  ]);
});

const waiting = (jobNum: number): WorkflowRun => ({
  workflowRunId: `run-${jobNum}`,
  key: String(jobNum),
  title: `Job #${jobNum}`,
  workflow: "job",
  startedAt: "2026-12-01T10:00:00.000Z",
  status: "running",
  parts: [],
  stages: [],
  input: { jobNum },
  steps: [
    {
      stepId: "write",
      part: "tailor-cv",
      stage: "WriteCv",
      status: "running",
      startedAt: "2026-12-01T10:00:00.000Z",
      command: RunAgentSession.name,
      commandId: "write",
      question: "What is your notice period?",
      waiting: true,
      lines: [],
    },
  ],
  done: [],
  succeeded: {},
  sessions: {},
});

test("the jobs table marks a job that needs you", () => {
  state.workflows = { "run-2": waiting(2) };
  const container = renderTable();

  const titles = adRows(container).map(
    (each) => each.querySelector("td")?.textContent,
  );
  expect(titles).toEqual(["Staff engineer", "Senior engineerNeeds you"]);
  expect(
    adRows(container)[1]!.querySelector(".text-attention")?.textContent,
  ).toBe("Needs you");
});
