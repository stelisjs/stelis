import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  RunAgentSession,
  type WorkflowDescription,
  type WorkflowStep,
  type WorkflowRun,
} from "stelisjs/events";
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
  interested: false,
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
  part: string,
  stage: string,
  fields: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  stepId: stage,
  part,
  stage,
  status: "succeeded",
  startedAt: "2026-12-01T10:00:00.000Z",
  command: stage,
  commandId: stage,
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
});

const workflows = (fields: Partial<WorkflowRun>) => ({
  "run-1": {
    workflowRunId: "run-1",
    key: "42",
    title: "Job #42: Senior Frontend Engineer at Acme",
    workflow: "job",
    startedAt: "2026-12-01T10:00:00.000Z",
    status: "succeeded",
    parts: [],
    stages: [],
    input: { jobNum: 42 },
    steps: [],
    done: [],
    succeeded: {},
    reports: {},
    sessions: {},
    ...fields,
  } satisfies WorkflowRun,
});

const part = (
  id: string,
  name: string,
  stage: string,
  requires: string,
): WorkflowDescription["parts"][number] => ({
  id,
  info: { name },
  requires: [requires],
  stages: [{ stage, command: RunAgentSession.name }],
});

const parts = [
  part("research-job", "Deep research", "Research", "worktree"),
  part("tailor-cv", "Tailor CV", "WriteCv", "research-job"),
  part("answer-form", "Answer form questions", "AnswerForm", "tailor-cv"),
];

const described: Record<string, WorkflowDescription> = {
  job: {
    id: "job",
    info: { name: "Application" },
    parts: [
      {
        id: "worktree",
        info: { name: "Add job worktree" },
        requires: [],
        stages: [{ stage: "AddJobWorktree", command: "AddJobWorktree" }],
      },
      ...parts,
    ],
  },
};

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
    described,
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

const application = () =>
  document.querySelector('[aria-label="Application"]') as HTMLElement;

const partsShown = () =>
  [...application().querySelectorAll('[aria-label="Parts"] > li')].map(
    (each) => [
      each.querySelector('[role="img"]')?.getAttribute("aria-label"),
      each.textContent,
    ],
  );

const sentAs = (name: string) => sent.filter(([each]) => each === name);

const status = () =>
  application().querySelector('[role="status"]')?.textContent;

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

test("the job page shows the application's row with the state of each part", () => {
  renderPage();
  expect(partsShown()).toEqual([
    ["Not run", "Add job worktree"],
    ["Not run", "Deep research"],
    ["Not run", "Tailor CV"],
    ["Not run", "Answer form questions"],
  ]);
  expect(status()).toBe("Not started");
  expect(named("Check progress")).toBeUndefined();

  rerender({
    workflows: workflows({
      status: "running",
      done: ["worktree", "research-job"],
      steps: [
        step("worktree", "AddJobWorktree"),
        step("research-job", "Research"),
        step("tailor-cv", "WriteCv", { status: "running" }),
      ],
    }),
  });
  expect(partsShown()).toEqual([
    ["Done", "Add job worktree"],
    ["Done", "Deep research"],
    ["Running", "Tailor CV"],
    ["Not run", "Answer form questions"],
  ]);
  expect(status()).toBe("Running");
  expect(named("Stop")).toBeDefined();

  rerender({
    workflows: workflows({
      status: "failed",
      done: ["worktree", "research-job"],
      steps: [
        step("worktree", "AddJobWorktree"),
        step("research-job", "Research"),
        step("tailor-cv", "WriteCv", { status: "failed" }),
      ],
    }),
  });
  expect(partsShown()[2]).toEqual(["Failed", "Tailor CV"]);
  expect(status()).toBe("Tailor CV failed");
  expect(named("Continue")).toBeDefined();
});

test("Interested sends SetJobAdInterest, and the pressed toggle sends it off again", async () => {
  renderPage();
  expect(application().querySelector("button")).toBeNull();
  expect(named("Interested").getAttribute("aria-pressed")).toBe("false");
  await act(async () => named("Interested").click());
  expect(sentAs("SetJobAdInterest")).toEqual([
    ["SetJobAdInterest", { jobNum: 42, interested: true }],
  ]);

  sent.length = 0;
  rerender({ ads: { 42: { ...ad, interested: true } } });
  expect(named("Interested").getAttribute("aria-pressed")).toBe("true");
  await act(async () => named("Interested").click());
  expect(sentAs("SetJobAdInterest")).toEqual([
    ["SetJobAdInterest", { jobNum: 42, interested: false }],
  ]);
});

test("Continue sends StartApplication from the stage that stopped, and Stop stops the run", async () => {
  renderPage({
    workflows: workflows({
      status: "failed",
      steps: [
        step("research-job", "Research"),
        step("tailor-cv", "WriteCv"),
        step("tailor-cv", "Compile", { status: "failed" }),
      ],
    }),
  });
  await act(async () => named("Continue").click());
  expect(sentAs("StartApplication")).toEqual([
    [
      "StartApplication",
      { jobNum: 42, from: { part: "tailor-cv", stage: "Compile" } },
    ],
  ]);

  sent.length = 0;
  rerender({ workflows: workflows({ status: "succeeded" }) });
  expect(named("Start again")).toBeUndefined();

  rerender({
    workflows: workflows({
      status: "running",
      steps: [step("research-job", "Research", { status: "running" })],
    }),
  });
  await act(async () => named("Stop").click());
  expect(sentAs("StopWorkflow")).toEqual([
    ["StopWorkflow", { workflowRunId: "run-1" }],
  ]);
});

test("the row reads Needs you while the assistant waits for an answer", () => {
  renderPage({
    workflows: workflows({
      status: "running",
      steps: [
        step("tailor-cv", "WriteCv", {
          status: "running",
          command: RunAgentSession.name,
          question: "What is your notice period?",
          waiting: true,
        }),
      ],
    }),
  });

  const shown = application().querySelector('[role="status"]');
  expect(shown?.textContent).toBe("Needs you");
  expect(shown?.className).toContain("text-attention");
});

test("Check progress opens the job's run", async () => {
  renderPage({ jobs: { 42: job() }, workflows: workflows({}) });

  await act(async () => named("Check progress").click());
  expect(sentAs("OpenRun")).toEqual([
    ["OpenRun", { workflow: "job", run: "42" }],
  ]);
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
