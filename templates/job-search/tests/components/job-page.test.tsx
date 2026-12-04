import { act, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { WorkflowStep, WorkflowRun } from "stelisjs/events";
import type {
  ChatConversationProps,
  ChatEntry,
  ChatWork,
} from "stelisjs/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  JobAd,
  JobAdRow,
  JobFile,
  JobFileContent,
  ScenarioInfo,
} from "../../events/schema.ts";
import type { Job } from "../../projections/jobSearch.ts";
import { Chats } from "../../ui/job-search/Chats.tsx";
import { JobPage } from "../../ui/job-search/JobPage.tsx";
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

const ANSWERS = "application/answers.md";

const scenario = (
  id: string,
  name: string,
  stages: [stage: string, started?: string][],
): ScenarioInfo => ({
  id,
  info: { name, description: `${name}.` },
  stages: stages.map(([stage, started]) => ({
    workflow: id,
    stage,
    ...(started === undefined ? {} : { info: { started } }),
  })),
});

const scenarios: ScenarioInfo[] = [
  scenario("research-job", "Deep research", [
    ["Research", "has started getting more details on the job"],
  ]),
  scenario("tailor-cv", "Tailor CV", [
    ["WriteCv", "has started writing a CV for this job"],
    ["Compile"],
    ["Commit"],
  ]),
  scenario("answer-form", "Answer form questions", [
    ["AnswerForm", "has started answering the application form"],
  ]),
];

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
  thread: { channelId: "jobs", threadId: "job-42" },
  directory: "42-acme-senior-frontend-engineer",
  branch: "jobs/42-acme-senior-frontend-engineer",
  worktree: "/worktrees/42-acme-senior-frontend-engineer",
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
    pending: { messages: {}, sessions: {} },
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
  chat.entries = [];
  chat.props = undefined;
  chat.work = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function renderPage(
  fields: Partial<State> = {},
  entries: ChatEntry[] = [],
): HTMLElement {
  state.current = {
    ...initial,
    page: "job",
    jobNum: 42,
    tab: "overview",
    ads: { 42: ad },
    scenarios,
    chats: [{ chat: 42, minimized: false }],
    ...fields,
  };
  chat.entries = entries;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<Page />));
  return container;
}

const Page = () => (
  <>
    <JobPage jobNum={42} />
    <Chats />
  </>
);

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

test("Chat opens the chat of the job, whose header names the job and its company, and a job without a thread shows the empty message in it", async () => {
  const container = renderPage({ chats: [] });

  expect(container.querySelector('[aria-label^="Chat: "]')).toBeNull();
  await act(async () => named("Chat").click());
  expect(sent).toContainEqual(["OpenChat", { chat: 42 }]);

  rerender({ chats: [{ chat: 42, minimized: false }] });
  const activity = container.querySelector(
    '[aria-label="Chat: Senior Frontend Engineer"]',
  )!;
  expect(activity.querySelector("header")?.textContent).toContain(
    "Senior Frontend EngineerAcme",
  );
  expect(activity.textContent).toContain("Nothing here yet");
  expect(activity.textContent).toContain(
    "Ask about this job, or press  to start the workflow.",
  );
  expect(chat.props?.threadId).toBeUndefined();
  expect(chat.props?.onSend).toBeTypeOf("function");
  expect(chat.props?.labels?.threadMessage).toBe("Ask about this job");
  expect(workflowStatus()).toBe("Not started");
});

test("the start of a bot stage reads @job-researcher has started getting more details on the job, and below it reads @job-researcher: claude session in progress…, whose link opens the session in a dialog", () => {
  chat.work = { bot: "job-researcher", runId: "run-1" };
  const container = renderPage(
    {
      jobs: { 42: job() },
      workflows: workflows({
        status: "running",
        steps: [
          step("research-job", "Research", {
            stepId: "start",
            status: "running",
            bot: "job-researcher",
            runId: "run-1",
          }),
        ],
      }),
    },
    [
      {
        id: "start",
        from: "system",
        text: "@job-researcher research this job",
        data: {
          workflow: "research-job",
          stage: "Research",
          status: "started",
        },
      },
      { id: "compile", from: "system", text: "Compile started" },
    ],
  );

  const [start, compile, working] =
    container.querySelectorAll('[role="log"] > p');
  expect(start?.textContent).toBe(
    "@job-researcher has started getting more details on the job",
  );
  expect(start?.querySelector(".shimmer")).toBeNull();
  expect(compile?.textContent).toBe("compile started");
  expect(working?.textContent).toBe(
    "@job-researcher: claude session in progress…",
  );
  const link = working?.querySelector("a");
  expect(link?.getAttribute("href")).toBe("/sessions/run-1");
  act(() => link?.click());
  expect(sent).toContainEqual(["WatchSession", { runId: "run-1" }]);
});

test("a bot message shows its avatar and name, and Used tools lists its tool calls", async () => {
  const container = renderPage({ jobs: { 42: job() } }, [
    {
      id: "tool",
      from: "tool",
      authorId: "job-researcher",
      runId: "run-1",
      text: "Acme engineering blog",
      tool: { name: "WebSearch", status: "done" },
    },
    {
      id: "answer",
      from: "bot",
      authorId: "job-researcher",
      runId: "run-1",
      text: "Acme has **six** engineers.",
    },
  ]);

  const message = container.querySelector(
    'article[aria-label="Job researcher"]',
  )!;
  expect(message.querySelector("svg path")).toBeTruthy();
  expect(message.querySelector("strong")?.textContent).toBe("Job researcher");
  expect(message.textContent).not.toContain("WebSearch");

  await act(async () => named("Message options").click());
  const items = () => [...document.querySelectorAll('[role="menuitem"]')];
  expect(items().map((each) => each.textContent)).toEqual([
    "Used tools",
    "Open claude session",
  ]);
  await act(async () => (items()[0] as HTMLElement).click());

  const tools = message.querySelector('[aria-label="Used tools"]')!;
  expect(
    [...tools.querySelectorAll("li")].map((each) => each.textContent),
  ).toEqual(["WebSearchAcme engineering blog"]);
});

test("the Workflow row reads Not started, 1 of 3 done, 1 to answer and Done as the scenarios finish", () => {
  const files: JobFile[] = [file(ANSWERS)];
  renderPage({ jobs: { 42: job() }, files: { 42: files } });
  expect(workflowStatus()).toBe("Not started");

  rerender({
    workflows: workflows({
      done: ["research-job"],
      steps: [step("research-job", "Research")],
    }),
  });
  expect(workflowStatus()).toBe("1 of 3 done");

  rerender({
    workflows: workflows({
      done: ["research-job", "tailor-cv", "answer-form"],
      steps: [step("answer-form", "AnswerForm")],
    }),
    contents: { 42: { [ANSWERS]: content(ANSWERS, ANSWERED) } },
  });
  expect(workflowStatus()).toBe("1 to answer");

  rerender({
    contents: {
      42: {
        [ANSWERS]: content(ANSWERS, `${ANSWERED}\n€80k a year.`),
      },
    },
  });
  expect(workflowStatus()).toBe("Done");
});

test("▷ sends StartWorkflow without the unticked scenarios", async () => {
  renderPage({ jobs: { 42: job() }, skipped: { 42: ["tailor-cv"] } });

  await act(async () => named("Edit the workflow").click());
  expect(
    [...document.querySelectorAll('[aria-label^="Run "]')].map((each) => [
      each.getAttribute("aria-label"),
      each.getAttribute("aria-checked"),
    ]),
  ).toEqual([
    ["Run Deep research", "true"],
    ["Run Tailor CV", "false"],
    ["Run Answer form questions", "true"],
  ]);
  await act(async () =>
    (
      document.querySelector('[aria-label="Run Deep research"]') as HTMLElement
    ).click(),
  );
  expect(sent).toContainEqual([
    "ToggleScenario",
    { jobNum: 42, scenario: "research-job" },
  ]);
  await act(async () => named("Done editing the workflow").click());
  await act(async () => named("Start").click());

  expect(sent).toContainEqual([
    "StartWorkflow",
    { jobNum: 42, scenarios: ["research-job", "answer-form"] },
  ]);
});

test("the breakdown lists the stages of Tailor CV with their states", () => {
  const container = renderPage({
    jobs: { 42: job() },
    workflows: workflows({
      status: "running",
      done: ["research-job"],
      steps: [
        step("tailor-cv", "WriteCv"),
        step("tailor-cv", "Compile", {
          status: "running",
          startedAt: "2026-12-01T12:00:00.000Z",
        }),
      ],
    }),
  });

  expect(workflowStatus()).toBeUndefined();
  expect(
    container.querySelector('[aria-label="Workflow"] [aria-label="Running"]'),
  ).not.toBeNull();
  const stages = container.querySelector('[aria-label="Stages of Tailor CV"]')!;
  expect(
    [...stages.querySelectorAll("li")].map((each) => [
      each.textContent,
      each.querySelector('[role="img"]')?.getAttribute("aria-label"),
    ]),
  ).toEqual([
    ["Write cv", "Done"],
    ["Compile", "Running"],
    ["Commit", "Not run"],
  ]);
});

test("while the workflow runs, Stop sits beside the running icon and sends StopWorkflow", async () => {
  renderPage({
    jobs: { 42: job() },
    workflows: workflows({
      status: "running",
      steps: [step("tailor-cv", "WriteCv", { status: "running" })],
    }),
  });

  expect(named("Start")).toBeUndefined();
  await act(async () => named("Stop").click());

  expect(sent).toContainEqual(["StopWorkflow", { jobNum: 42 }]);
});

test("a stopped workflow reads Tailor CV stopped, shows the stopped stage as not run and offers Continue", () => {
  const container = renderPage({
    jobs: { 42: job() },
    workflows: workflows({
      status: "failed",
      stopped: true,
      done: ["research-job"],
      steps: [
        step("tailor-cv", "WriteCv"),
        step("tailor-cv", "Compile", { status: "failed", stopped: true }),
      ],
    }),
  });

  expect(workflowStatus()).toBe("Tailor CV stopped");
  expect(named("Stop")).toBeUndefined();
  expect(named("Continue")).toBeDefined();
  act(() =>
    (
      document.querySelector(
        '[aria-controls="workflow-breakdown"]',
      ) as HTMLElement
    ).click(),
  );
  const stages = container.querySelector('[aria-label="Stages of Tailor CV"]')!;
  expect(
    [...stages.querySelectorAll('[role="img"]')].map((each) =>
      each.getAttribute("aria-label"),
    ),
  ).toEqual(["Done", "Not run", "Not run"]);
});

test("a failed bot stage reads Tailor CV failed, posts its reason in the thread and offers Start", () => {
  const container = renderPage(
    {
      jobs: { 42: job() },
      workflows: workflows({
        status: "failed",
        steps: [
          step("tailor-cv", "WriteCv", {
            stepId: "start",
            status: "failed",
            bot: "cv-tailor",
            output: "The session exited with code 1.",
          }),
        ],
      }),
    },
    [
      {
        id: "failed",
        from: "system",
        text: "Write cv failed",
        data: {
          workflow: "tailor-cv",
          stage: "WriteCv",
          stepId: "start",
          status: "failed",
          reason: "The session exited with code 1.",
        },
      },
    ],
  );

  expect(workflowStatus()).toBe("Tailor CV failed");
  expect(named("Stop")).toBeUndefined();
  expect(named("Start")).toBeDefined();
  expect(container.querySelector('[role="log"] > p')?.textContent).toBe(
    "write cv failed: The session exited with code 1.",
  );
  act(() =>
    (
      document.querySelector(
        '[aria-controls="workflow-breakdown"]',
      ) as HTMLElement
    ).click(),
  );
  const stages = container.querySelector('[aria-label="Stages of Tailor CV"]')!;
  expect(
    [...stages.querySelectorAll('[role="img"]')].map((each) =>
      each.getAttribute("aria-label"),
    ),
  ).toEqual(["Failed", "Not run", "Not run"]);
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
