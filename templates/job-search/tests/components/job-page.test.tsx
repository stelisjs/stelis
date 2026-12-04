import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { WorkflowStep, WorkflowRun } from "stelisjs/events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  JobAd,
  JobAdRow,
  JobFile,
  JobFileContent,
} from "../../events/schema.ts";
import type { Job } from "../../projections/jobSearch.ts";
import { JobPage } from "../../ui/job-search/JobPage.tsx";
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

const ANSWERS = "application/answers.md";

const ad: JobAd = {
  jobNum: 42,
  url: "https://linkedin.example.com/jobs/42",
  title: "Senior Frontend Engineer",
  company: "Acme",
  recruiter: "Acme",
  location: "Zagreb",
  country: "HR",
  remote: "hybrid",
  eligibility: "EU residents",
  seniority: "senior",
  employment: "full-time",
  experience: 5,
  stack: ["TypeScript", "React", "Node.js"],
  salary: { min: 70000, max: 85000, currency: "EUR", period: "year" },
  source: "LinkedIn",
  postedAt: "2026-11-28",
  applyBy: "2026-12-17",
  summary: "Works on the editor.",
  foundAt: "2026-11-29T10:00:00.000Z",
  status: "shortlisted",
  description: "## About the role\n\nBuild the **editor**.",
  checked: true,
  directory: "jobs/42-acme-senior-frontend-engineer",
  duplicates: [
    {
      jobNum: 43,
      url: "https://indeed.example/43",
      source: "Indeed",
      title: "Senior Frontend Engineer",
      company: "Acme",
    },
  ],
};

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

const job = (): Job => ({
  jobNum: 42,
  title: ad.title,
  company: ad.company,
  workspace: {
    directory: "42-acme-senior-frontend-engineer",
    branch: "jobs/42-acme-senior-frontend-engineer",
    worktree: "/worktrees/42-acme-senior-frontend-engineer",
  },
  thread: { channelId: "jobs", threadId: "job-42" },
});

const workflows = (fields: Partial<WorkflowRun>) => ({
  "run-1": {
    workflowRunId: "run-1",
    channelId: "jobs",
    threadId: "job-42",
    workflow: "job",
    status: "succeeded",
    stages: [],
    input: { jobNum: 42 },
    steps: [],
    done: [],
    pending: { messages: {}, sessions: {}, ended: [] },
    ...fields,
  } satisfies WorkflowRun,
});

const file = (path: string, modifiedAt = "2026-12-01T11:00:00.000Z") => ({
  path,
  size: 10,
  modifiedAt,
});

const content = (
  path: string,
  text: string,
  mediaType = "text/markdown",
): JobFileContent => ({
  path,
  mediaType,
  modifiedAt: "2026-12-01T11:00:00.000Z",
  content: Buffer.from(text).toString("base64"),
});

const ANSWERED = [
  "https://acme.example.com/apply",
  "",
  "## Why do you want to work at Acme?",
  "",
  "I have built a collaborative editor for four years.",
  "",
  "## What are your salary expectations?",
  "",
].join("\n");

const row = (jobNum: number) => ({ jobNum }) as JobAdRow;

let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00"));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function renderPage(fields: Partial<State> = {}): HTMLElement {
  state.current = {
    ...initial,
    page: "job",
    jobNum: 42,
    tab: "overview",
    ads: { 42: ad },
    ...fields,
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<Page />));
  return container;
}

const Page = () => <JobPage jobNum={42} />;

const rerender = (fields: Partial<State>) => {
  state.current = { ...state.current, ...fields };
  act(() => root!.render(<Page />));
};

const named = (name: string) =>
  [...document.querySelectorAll("button, [role='tab']")].find(
    (each) =>
      each.getAttribute("aria-label") === name || each.textContent === name,
  ) as HTMLElement;

const workflowStatus = () =>
  document.querySelector('[aria-label="Workflow"] [role="status"]')
    ?.textContent;

test("the Overview shows the facts in their order beside the description, with every source as a link", () => {
  const container = renderPage();

  const facts = [...container.querySelectorAll('[aria-label="Facts"] > div')];
  expect(
    facts.map((each) => [
      each.querySelector("dt")?.textContent,
      each.querySelector("dd")?.textContent,
    ]),
  ).toEqual([
    ["Status", "Shortlisted"],
    ["Company", "Acme recruiter"],
    ["Sources", "LinkedIn, Indeed"],
    ["Location", "Hybrid in Zagreb, CroatiaEU residents"],
    ["Salary", "€70k to €85k"],
    ["Role", "Senior, full-time"],
    ["Experience", "5+ years of experience"],
    ["Posted", "Posted 3 days ago"],
    ["Apply by", "Apply by 17 Dec"],
    ["Stack", "TypeScript, React, Node.js"],
  ]);
  expect([...facts[2]!.querySelectorAll("a")].map((link) => link.href)).toEqual(
    [ad.url, "https://indeed.example/43"],
  );
  expect(
    container.querySelector('[aria-label="Job ad"] strong')?.textContent,
  ).toBe("editor");
});

test("an ad without postedAt shows when it was found", () => {
  const { postedAt: _, ...unposted } = ad;
  const container = renderPage({ ads: { 42: unposted } });

  const posted = [...container.querySelectorAll("dt")].find(
    (each) => each.textContent === "Posted",
  );
  expect(posted?.nextElementSibling?.textContent).toBe("Found 29 Nov");
});

test("the Files tab shows the number of files, and a dot until every file is opened", () => {
  const files = [file("research/company.md"), file("cv/cv.pdf")];
  renderPage({
    jobs: { 42: job() },
    files: { 42: files },
    opened: { 42: { "research/company.md": files[0]!.modifiedAt } },
  });

  const tab = named("Files2");
  expect(tab.querySelector('[aria-label="New files"]')).not.toBeNull();
  rerender({
    opened: {
      42: Object.fromEntries(files.map((each) => [each.path, each.modifiedAt])),
    },
  });
  expect(named("Files2").querySelector('[aria-label="New files"]')).toBeNull();
});

test("opening a file shows it and sends OpenJobFile", async () => {
  const files = [file("research/company.md")];
  const container = renderPage({
    tab: "files",
    jobs: { 42: job() },
    files: { 42: files },
  });
  expect(container.textContent).toContain("Select a file to read it.");

  const tree = container.querySelector('[aria-label="Files"]')!;
  const item = [
    ...(tree.shadowRoot ?? tree).querySelectorAll("[data-item-path]"),
  ].find(
    (each) => each.getAttribute("data-item-path") === "research/company.md",
  ) as HTMLElement;
  await act(async () => item.click());
  expect(sent).toContainEqual([
    "OpenJobFile",
    { jobNum: 42, path: "research/company.md" },
  ]);

  rerender({
    file: "research/company.md",
    contents: {
      42: {
        "research/company.md": content(
          "research/company.md",
          "## Acme\n\nSix **engineers**.",
        ),
      },
    },
  });
  const view = container.querySelector('[aria-label="research/company.md"]')!;
  expect(view.querySelector("strong")?.textContent).toBe("engineers");
  expect(view.textContent).toContain("Open in a new tab");
});

function renderAnswers() {
  return renderPage({
    tab: "files",
    file: ANSWERS,
    jobs: { 42: job() },
    files: { 42: [file(ANSWERS)] },
    contents: { 42: { [ANSWERS]: content(ANSWERS, ANSWERED) } },
  });
}

test("application/answers.md lists the questions with their answers and marks the one without an answer", () => {
  const container = renderAnswers();

  const questions = [
    ...container.querySelectorAll('[aria-label="Questions"] > li'),
  ];
  expect(
    questions.map((each) => each.querySelector("h4")?.textContent),
  ).toEqual([
    "1.Why do you want to work at Acme?",
    "2.What are your salary expectations?",
  ]);
  expect(questions[0]!.querySelector("p")?.textContent).toBe(
    "I have built a collaborative editor for four years.",
  );
  expect(questions[0]!.textContent).toContain("Copy");
  expect(questions[1]!.textContent).toContain("Needs your answer");
  expect(questions[1]!.querySelector("button")).toBeNull();
});

test("Copy writes the answer to the clipboard", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const container = renderAnswers();

  const copy = [...container.querySelectorAll("button")].find(
    (each) => each.textContent === "Copy",
  )!;
  await act(async () => copy.click());

  expect(writeText).toHaveBeenCalledWith(
    "I have built a collaborative editor for four years.",
  );
  vi.unstubAllGlobals();
});

const chats = () => sent.filter(([name]) => name.endsWith("Chat"));

test("Chat opens the jobs channel for a job without a thread, and the job's thread once it has one", async () => {
  renderPage();
  await act(async () => named("Chat").click());
  expect(chats()).toEqual([["OpenChat", { channel: "jobs" }]]);

  sent.length = 0;
  act(() => root?.unmount());
  renderPage({ jobs: { 42: job() } });
  await act(async () => named("Chat").click());
  expect(chats()).toEqual([
    ["OpenChat", { channel: "jobs", thread: "job-42" }],
  ]);
});

test("when the job's thread opens, the page opens the thread's chat and minimizes the jobs channel", () => {
  renderPage();
  expect(chats()).toEqual([]);

  rerender({ jobs: { 42: job() } });
  expect(chats()).toEqual([
    ["OpenChat", { channel: "jobs", thread: "job-42" }],
    ["MinimizeChat", { channel: "jobs" }],
  ]);
});

test("a job that already has a thread opens no chat on its own", () => {
  renderPage({ jobs: { 42: job() } });
  expect(sent.some(([name]) => name === "OpenChat")).toBe(false);
});

test("› opens the next listed job and is disabled on the last one", async () => {
  renderPage({
    listed: { ...initial.listed, rows: [row(41), row(42), row(44)] },
  });

  await act(async () => named("Next job").click());
  expect(sent).toContainEqual(["OpenJob", { jobNum: 44 }]);

  rerender({ listed: { ...initial.listed, rows: [row(41), row(42)] } });
  expect(named("Next job").hasAttribute("disabled")).toBe(true);
  expect(named("Previous job").hasAttribute("disabled")).toBe(false);

  rerender({ listed: { ...initial.listed, rows: [row(41)] } });
  expect(named("Next job")).toBeUndefined();
});
