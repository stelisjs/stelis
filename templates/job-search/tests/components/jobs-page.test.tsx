import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import {
  RunAgentSession,
  type WorkflowRun,
  type WorkflowRuns,
} from "stelisjs/events";
import type { JobAdRow } from "../../events/schema.ts";
import { JobList } from "../../ui/job-search/JobsPage.tsx";
import { initialView } from "../../ui/job-search/state.ts";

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

function renderList(
  view: Partial<typeof initialView> = {},
  rows = [
    row(3, "Staff engineer", "Globex"),
    row(2, "Senior engineer", "Acme"),
  ],
): HTMLElement {
  state.view = { ...initialView, pageSize: 2, ...view };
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
  act(() => root!.render(<JobList />));
  return container;
}

const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (button) => button.getAttribute("aria-label") === name,
  )!;

const cards = (container: HTMLElement) => [
  ...container.querySelectorAll("article"),
];

const categoriesOf = (card: Element) =>
  Object.fromEntries(
    [...card.querySelectorAll("dl > div")].map((category) => [
      category.querySelector("dt")?.textContent,
      [...category.querySelectorAll("dd")].map((each) => each.textContent),
    ]),
  );

const filterGroup = (title: string) =>
  [...document.querySelectorAll("fieldset")].find(
    (fieldset) => fieldset.querySelector("legend")?.textContent === title,
  )!;

const optionsOf = (title: string) =>
  [...filterGroup(title).querySelectorAll("label")].map(
    (option) => option.textContent,
  );

const check = (title: string, label: string) =>
  act(() =>
    (
      [...filterGroup(title).querySelectorAll("label")]
        .find((option) => option.textContent?.startsWith(label))!
        .querySelector("input") as HTMLElement
    ).click(),
  );

test("the list shows one card per job ad, one below the other, and the range of all of them", () => {
  const container = renderList();

  expect(
    cards(container).map((card) => [
      card.querySelector("h3")?.textContent,
      card.querySelector("header p")?.textContent,
    ]),
  ).toEqual([
    ["Staff engineer", "Globex"],
    ["Senior engineer", "Acme"],
  ]);
  expect(container.textContent).toContain("What job #2 is.");
  expect(container.textContent).toContain("5 job ads");
  expect(container.querySelector('[aria-label="Page"]')?.textContent).toBe(
    "1–2 of 5",
  );
});

test("a click on a card opens its job, and a click on next goes to the next page", () => {
  const container = renderList();

  act(() => cards(container)[0]!.click());
  act(() => buttonNamed("Next page").click());
  expect(sent).toEqual([
    ["OpenJob", { jobNum: 3 }],
    ["ChangeJobAdsView", { ...state.view, page: 1 }],
  ]);
});

test("a card groups the ad into location, role, salary and stack", () => {
  const container = renderList({}, [
    row(3, "Staff engineer", "Globex", { eligibility: "EU residents" }),
  ]);

  const [card] = cards(container);
  expect(categoriesOf(card!)).toEqual({
    Location: ["Remote in Zagreb, Croatia", "EU residents"],
    Role: ["Senior, full-time, 5+ years"],
    Salary: ["€70k to €85k"],
    Stack: ["TypeScriptNode.js"],
  });
  expect(card!.querySelector("footer")?.textContent).toBe(
    "Found 25 Nov · LinkedIn",
  );
});

test("a card marks the categories the ad does not state", () => {
  const container = renderList({}, [
    row(4, "Platform engineer", "Initech", {
      location: undefined,
      country: undefined,
      remote: "unknown",
      seniority: "unknown",
      employment: "unknown",
      experience: undefined,
      salary: undefined,
      stack: [],
    }),
  ]);

  expect(categoriesOf(cards(container)[0]!)).toEqual({
    Location: ["—"],
    Role: ["—"],
    Salary: ["—"],
    Stack: ["—"],
  });
});

test("the sidebar lists each filter value with its count and sends the checked ones", () => {
  renderList();

  expect(optionsOf("Status")).toEqual([
    "New4",
    "Shortlisted1",
    "Applied0",
    "Dismissed0",
  ]);
  check("Status", "Shortlisted");
  expect(sent).toEqual([
    ["ChangeJobAdsView", { ...state.view, page: 0, status: ["shortlisted"] }],
  ]);
});

test("the Country filter lists the most common country first and sends the chosen codes", () => {
  renderList({ country: ["HR"] });

  expect(optionsOf("Country")).toEqual(["Croatia3", "Germany2"]);
  check("Country", "Germany");
  expect(sent).toEqual([
    ["ChangeJobAdsView", { ...state.view, page: 0, country: ["HR", "DE"] }],
  ]);
});

test("the Experience filter lists the years in order and sends the chosen numbers", () => {
  renderList();

  expect(optionsOf("Experience")).toEqual([
    "3+ years1",
    "5+ years3",
    "10+ years1",
  ]);
  check("Experience", "5+");
  expect(sent).toEqual([
    ["ChangeJobAdsView", { ...state.view, page: 0, experience: [5] }],
  ]);
});

test("clear filters keeps the sort and drops every filter", () => {
  renderList({
    text: "react",
    status: ["new"],
    duplicates: true,
    sort: { column: "salary", desc: true },
    page: 1,
  });

  act(() =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Clear filters")!
      .click(),
  );
  expect(sent).toEqual([
    [
      "ChangeJobAdsView",
      {
        duplicates: false,
        sort: { column: "salary", desc: true },
        page: 0,
        pageSize: 2,
      },
    ],
  ]);
});

test("the sort menu sends the chosen order from the first page", async () => {
  renderList({ page: 1 });

  expect(buttonNamed("Sort job ads").textContent).toContain("Newest found");
  await act(async () => buttonNamed("Sort job ads").click());
  await act(async () =>
    (
      [...document.querySelectorAll('[role="option"]')].find(
        (option) => option.textContent === "Highest salary",
      ) as HTMLElement
    ).click(),
  );
  expect(sent).toEqual([
    [
      "ChangeJobAdsView",
      { ...state.view, page: 0, sort: { column: "salary", desc: true } },
    ],
  ]);
});

test("an estimated salary starts with ~", () => {
  const container = renderList({}, [
    row(4, "Platform engineer", "Initech", {
      salary: { min: 500, currency: "GBP", period: "day", estimated: true },
    }),
    row(5, "Backend engineer", "Umbrella", {
      salary: { max: 85000, currency: "EUR", period: "year", estimated: true },
    }),
  ]);

  expect(cards(container).map((card) => categoriesOf(card)["Salary"])).toEqual([
    ["~from £500 a day"],
    ["~up to €85k"],
  ]);
});

test("a company posted by a recruiter shows via the recruiter, and a recruiter posting as itself shows recruiter", () => {
  const container = renderList({}, [
    row(4, "Platform engineer", "Initech", { recruiter: "Hays" }),
    row(5, "Backend engineer", "Hays", { recruiter: "Hays" }),
  ]);

  expect(
    cards(container).map((card) => card.querySelector("header p")?.textContent),
  ).toEqual(["Initech via Hays", "Hays recruiter"]);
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
  reports: {},
  sessions: {},
});

test("a job that needs you says so next to its title", () => {
  state.workflows = { "run-2": waiting(2) };
  const container = renderList();

  expect(
    cards(container).map((card) => card.querySelector("h3")?.textContent),
  ).toEqual(["Staff engineer", "Senior engineerNeeds you"]);
  expect(
    cards(container)[1]!.querySelector(".text-attention")?.textContent,
  ).toBe("Needs you");
});
