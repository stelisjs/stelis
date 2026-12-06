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
import type { WorkflowDescription } from "../../core/system/events/stelis-events.js";
import { STEP_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { RunAgentSession } from "../../core/system/commands/stelis-commands.js";
import { Chat, StelisProvider } from "../index.js";
import {
  done,
  json,
  payloads,
  rejected,
  systemRequest,
} from "./system-fetch.js";

const SESSION = RunAgentSession.name;

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const findAds = {
  id: "find-ads",
  info: { name: "Find job ads" },
  requires: [],
  stages: [{ stage: "FindAds", command: SESSION }],
};
const deduplicate = {
  id: "deduplicate",
  requires: ["find-ads"],
  stages: [{ stage: "Deduplicate", command: SESSION }],
};
const search: WorkflowDescription = {
  id: "search",
  info: { name: "Search" },
  parts: [findAds, deduplicate],
};
const job: WorkflowDescription = {
  id: "job",
  info: { name: "Application" },
  needsInput: true,
  parts: [
    {
      id: "write-cv",
      info: { name: "Write cv" },
      requires: [],
      stages: [{ stage: "WriteCv", command: SESSION }],
    },
    {
      id: "compile",
      info: { name: "Compile" },
      requires: ["write-cv"],
      stages: [{ stage: "Compile", command: "Compile" }],
    },
  ],
};
const release: WorkflowDescription = {
  id: "release",
  info: { name: "Release" },
  parts: [
    {
      id: "build",
      requires: [],
      stages: [{ stage: "Build", command: "Build" }],
    },
    {
      id: "docs",
      info: { name: "Write docs" },
      requires: ["build"],
      stages: [{ stage: "WriteDocs", command: SESSION }],
    },
    {
      id: "review",
      info: { name: "Review" },
      requires: ["build"],
      stages: [{ stage: "Review", command: SESSION }],
    },
    {
      id: "publish",
      requires: ["docs", "review"],
      stages: [{ stage: "Publish", command: "Publish" }],
    },
  ],
};

function server(
  start: () => Response = () => done(),
  workflows: WorkflowDescription[] = [search, job],
) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListWorkflows":
        return json({ workflows });
      case "stelis.ListBots":
        return json({ bots: [{ id: "researcher", name: "researcher" }] });
      case "stelis.ListDynamicBotTemplates":
        return json({ templates: [] });
      case "stelis.StartWorkflow":
        return start();
      case "stelis.StopWorkflow":
        return done({ stopped: true });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

let position = 0;

async function deliver(...events: [type: string, payload: object][]) {
  await act(async () => {
    MockWebSocket.last.deliver(
      ...events.map(([type, payload]) =>
        envelope(++position, `stelis.${type}`, payload),
      ),
    );
  });
  await settle();
}

async function render() {
  position = 0;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await deliver([
    "ChannelOpened",
    {
      channelId: "general",
      name: "General",
      bots: [{ bot: "researcher", notify: "all" }],
    },
  ]);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
}

interface Run {
  workflowRunId: string;
  workflow: WorkflowDescription;
  key: string;
  title: string;
  input?: object;
}

const planned = (parts: WorkflowDescription["parts"]) => ({
  parts: parts.map(({ id, requires }) => ({ id, requires })),
  stages: parts.flatMap(({ id, stages }) =>
    stages.map(({ stage, command }) => ({ part: id, stage, command })),
  ),
});
const started = (run: Run, parts = run.workflow.parts) =>
  [
    [
      "WorkflowStarted",
      {
        workflowRunId: run.workflowRunId,
        key: run.key,
        title: run.title,
        workflow: run.workflow.id,
        ...planned(parts),
        input: run.input ?? {},
      },
    ],
  ] as [string, object][];
const commandOf = (stage: string) =>
  ["Compile", "Build", "Publish"].includes(stage) ? stage : SESSION;
const stageStarted = (
  run: Run,
  stage: { stage: string } & Record<string, unknown>,
) =>
  [
    "StageStarted",
    {
      workflowRunId: run.workflowRunId,
      command: commandOf(stage.stage),
      ...stage,
    },
  ] as [string, object];
const stageEnded = (run: Run, stage: object) =>
  ["StageEnded", { workflowRunId: run.workflowRunId, ...stage }] as [
    string,
    object,
  ];
const runEnded = (run: Run, status: string, stopped?: true) =>
  [
    "WorkflowEnded",
    {
      workflowRunId: run.workflowRunId,
      workflow: run.workflow.id,
      status,
      ...(stopped ? { stopped } : {}),
    },
  ] as [string, object];
const session = (stepId: string, runId: string) =>
  [
    "RunStarted",
    {
      runId,
      runType: STEP_RUN_TYPE,
      tags: { commandId: stepId, session: { id: runId } },
    },
  ] as [string, object];

const asking = (run: Run, stage: { stage: string; part: string }) =>
  [
    stageStarted(run, {
      ...stage,
      stepId: `ask-${run.workflowRunId}`,
    }),
    session(`ask-${run.workflowRunId}`, `session-${run.workflowRunId}`),
    [
      "SessionTurnEnded",
      {
        runId: `session-${run.workflowRunId}`,
        sessionId: `session-${run.workflowRunId}`,
        message: "What is your notice period?",
      },
    ],
  ] as [string, object][];

const rowsIn = (selector: string) =>
  [
    ...(chatRoot()
      .querySelector(selector)
      ?.querySelectorAll(".stelis-chat-bot-row") ?? []),
  ].map((row) => [
    row.querySelector("strong")?.textContent,
    row.querySelector(".stelis-chat-row-unread")?.getAttribute("aria-label") ??
      null,
  ]);
const select = async (workflow: string) => {
  await click(
    chatRoot().querySelector(
      '.stelis-chat-navigation [aria-label^="Workflows"]',
    ),
  );
  await click(
    [
      ...chatRoot().querySelectorAll(
        ".stelis-chat-workflows-screen .stelis-chat-bot-row",
      ),
    ].find((row) => row.querySelector("strong")?.textContent === workflow) ??
      null,
  );
};
const runRows = () => [
  ...chatRoot().querySelectorAll<HTMLElement>(".stelis-chat-workflow-run"),
];
const listed = () =>
  runRows().map((row) => [
    row.querySelector('[role="img"]')?.getAttribute("aria-label"),
    row.querySelector("strong")?.textContent,
    row.querySelector('[role="status"]')?.textContent,
  ]);
const runView = () =>
  chatRoot().querySelector(".stelis-chat-workflow-run-view")!;
const modal = () => chatRoot().querySelector(".stelis-chat-terminal-modal");
const terminals = (...runs: object[]) =>
  act(async () => MockWebSocket.watching.terminals(runs));
const status = () => runView().querySelector('[role="status"]')?.textContent;
const named = (text: string) =>
  [...chatRoot().querySelectorAll<HTMLElement>("button")].find(
    (each) => each.textContent === text,
  ) ?? null;
const runButtons = () =>
  [...runView().querySelectorAll("button:not(.stelis-chat-workflow-run)")].map(
    (each) => each.textContent || each.getAttribute("aria-label"),
  );
const stages = () =>
  [...runView().querySelectorAll('ol[aria-label$=": stages"] > li')].map(
    (part) => [
      part.querySelector(":scope > div > div > span")?.textContent,
      part.querySelector('[role="img"]')?.getAttribute("aria-label"),
    ],
  );

const job12: Run = {
  workflowRunId: "run-12",
  workflow: job,
  key: "12",
  title: "Job #12: Senior Engineer at Acme",
  input: { jobNum: 12 },
};
const job13: Run = {
  workflowRunId: "run-13",
  workflow: job,
  key: "13",
  title: "Job #13: Staff Engineer at Globex",
  input: { jobNum: 13 },
};
const job14: Run = {
  workflowRunId: "run-14",
  workflow: job,
  key: "14",
  title: "Job #14: Tech Lead at Initech",
  input: { jobNum: 14 },
};
const job9: Run = {
  workflowRunId: "run-9",
  workflow: job,
  key: "9",
  title: "Job #9: Engineer at Hooli",
  input: { jobNum: 9 },
};
const searching: Run = {
  workflowRunId: "run-search",
  workflow: search,
  key: "run-search",
  title: "Search",
};

async function fourJobs() {
  await deliver(
    ...started(job14),
    stageStarted(job14, { part: "write-cv", stage: "WriteCv", stepId: "w14" }),
    stageEnded(job14, {
      part: "write-cv",
      stage: "WriteCv",
      stepId: "w14",
      status: "succeeded",
    }),
    runEnded(job14, "succeeded"),
    ...started(job9),
    stageStarted(job9, { part: "write-cv", stage: "WriteCv", stepId: "w9" }),
    stageEnded(job9, {
      part: "write-cv",
      stage: "WriteCv",
      stepId: "w9",
      status: "failed",
    }),
    runEnded(job9, "failed"),
    ...started(job12),
    ...asking(job12, { part: "write-cv", stage: "WriteCv" }),
    ...started(job13),
    stageStarted(job13, { part: "write-cv", stage: "WriteCv", stepId: "w13" }),
  );
}

test("Workflows lists the workflows apart from the chat, with the number of runs that need the user", async () => {
  server();
  await render();
  await fourJobs();

  expect(
    [...chatRoot().querySelectorAll(".stelis-chat-section")].map((each) =>
      each.getAttribute("aria-label"),
    ),
  ).toEqual(["Channels", "Direct messages"]);
  expect(rowsIn('.stelis-chat-section[aria-label="Channels"]')).toEqual([
    ["General", null],
  ]);

  await click(
    chatRoot().querySelector(
      '.stelis-chat-navigation [aria-label="Workflows, 2 Needs you"]',
    ),
  );
  expect(rowsIn(".stelis-chat-workflows-screen")).toEqual([
    ["Search", null],
    ["Application", "2 Needs you"],
  ]);
});

test("a workflow's pane lists its runs, the ones that need the user first, and a run's stages open under its row", async () => {
  server();
  await render();
  await fourJobs();

  await select("Application");

  expect(listed()).toEqual([
    [
      "Waiting for an answer",
      "Job #12: Senior Engineer at Acme",
      "Waiting for an answer",
    ],
    ["Failed", "Job #9: Engineer at Hooli", "Write cv failed"],
    ["Running", "Job #13: Staff Engineer at Globex", "Write cv"],
    ["Done", "Job #14: Tech Lead at Initech", "1 of 2 done"],
  ]);
  expect(chatRoot().querySelector(".stelis-chat-compose")).toBeNull();
  expect(chatRoot().querySelector('ol[aria-label$=": stages"]')).toBeNull();

  await click(runRows()[1]!);
  expect(runRows()).toHaveLength(4);
  expect(runView().querySelector("strong")?.textContent).toBe(
    "Job #9: Engineer at Hooli",
  );
  expect(stages()).toEqual([
    ["Write cv", "Failed"],
    ["Compile", "Not run"],
  ]);
  expect(runButtons()).toEqual(["Rerun"]);
  expect(
    chatRoot().querySelector(
      '.stelis-chat-workflows-screen :is([role="log"], .stelis-chat-compose)',
    ),
  ).toBeNull();
  expect(rowsIn(".stelis-chat-workflows-screen")).toEqual([
    ["Search", null],
    ["Application", "2 Needs you"],
  ]);

  await click(runRows()[1]!);
  expect(chatRoot().querySelector('ol[aria-label$=": stages"]')).toBeNull();
});

test("a workflow's row counts its runs, and the ones running once there are any", async () => {
  server();
  await render();
  await click(
    chatRoot().querySelector(
      '.stelis-chat-navigation [aria-label^="Workflows"]',
    ),
  );
  const summaries = () =>
    [
      ...chatRoot().querySelectorAll(
        ".stelis-chat-workflows-screen .stelis-chat-preview",
      ),
    ].map((each) => each.textContent);
  expect(summaries()).toEqual(["No runs yet", "No runs yet"]);

  await fourJobs();
  expect(summaries()).toEqual(["No runs yet", "2 running"]);
});

test("a workflow without input offers a new run, and starts it without a key", async () => {
  const fetch = server();
  await render();

  await select("Application");
  expect(named("Start a new run")).toBeNull();

  await select("Search");
  await click(named("Start a new run"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    { workflow: "search", input: {} },
  ]);
});

test("a run started from the pane opens once it is there", async () => {
  server(() => done({ workflowRunId: searching.workflowRunId }));
  await render();
  await select("Search");

  await click(named("Start a new run"));
  await settle();
  expect(chatRoot().querySelector(".stelis-chat-workflow-run-view")).toBeNull();

  await deliver(...started(searching));
  expect(runView().querySelector("strong")?.textContent).toBe("Search");
  expect(status()).toBe("Running");
});

test("shows why a start was refused", async () => {
  server(() => rejected("There is no active search."));
  await render();
  await select("Search");

  await click(named("Start a new run"));
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "There is no active search.",
  );
});

test("a run shows each part as the workflow runs, stops it, and starts it again for its key from the stage that stopped", async () => {
  const fetch = server();
  await render();
  await deliver(
    ...started(searching),
    stageStarted(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
    }),
  );
  await select("Search");
  await click(runRows()[0]!);

  expect(status()).toBe("Find job ads");
  expect(stages()).toEqual([
    ["Find job ads", "Running"],
    ["deduplicate", "Not run"],
  ]);
  expect(runButtons()).toEqual(["Pause"]);
  await click(named("Pause"));
  expect(payloads(fetch, "stelis.StopWorkflow")).toEqual([
    { workflowRunId: "run-search" },
  ]);

  await deliver(
    stageEnded(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      status: "succeeded",
    }),
    stageStarted(searching, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s2",
    }),
    stageEnded(searching, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s2",
      status: "failed",
      stopped: true,
    }),
    runEnded(searching, "failed", true),
  );
  expect(stages()).toEqual([
    ["Find job ads", "Done"],
    ["deduplicate", "Not run"],
  ]);
  expect(status()).toBe("deduplicate paused");
  expect(runButtons()).toEqual(["Rerun"]);
  await click(named("Rerun"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    {
      workflow: "search",
      key: "run-search",
      title: "Search",
      input: {},
      from: { part: "deduplicate", stage: "Deduplicate" },
    },
  ]);
});

test("a stage whose session ended a turn without finishing it waits for a reply until its next turn starts", async () => {
  server();
  await render();
  await deliver(
    ...started(searching),
    ...asking(searching, {
      part: "find-ads",
      stage: "FindAds",
    }),
  );
  await select("Search");
  await click(runRows()[0]!);

  expect(status()).toBe("Waiting for an answer");
  expect(runButtons()).toEqual(["Rerun", "Details"]);
  expect(stages()).toEqual([
    ["Find job ads", "Waiting for an answer"],
    ["deduplicate", "Not run"],
  ]);

  await deliver([
    "SessionTurnStarted",
    { runId: "session-run-search", sessionId: "session-run-search" },
  ]);
  expect(runButtons()).toEqual(["Pause"]);
  expect(status()).toBe("Find job ads");
  expect(stages()).toEqual([
    ["Find job ads", "Running"],
    ["deduplicate", "Not run"],
  ]);
});

test("a failed run starts again from the stage that failed with the parts before it still done, and a run that is done has no action", async () => {
  const fetch = server();
  await render();
  await deliver(
    ...started(searching),
    stageStarted(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
    }),
    stageEnded(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      status: "succeeded",
    }),
    stageStarted(searching, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s2",
    }),
    stageEnded(searching, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s2",
      status: "failed",
      reason: "out of tokens",
    }),
    runEnded(searching, "failed"),
  );
  await select("Search");
  await click(runRows()[0]!);
  expect(status()).toBe("deduplicate failed");

  expect(stages()).toEqual([
    ["Find job ads", "Done"],
    ["deduplicate", "Failed"],
  ]);
  await click(named("Rerun"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    {
      workflow: "search",
      key: "run-search",
      title: "Search",
      input: {},
      from: { part: "deduplicate", stage: "Deduplicate" },
    },
  ]);

  const again = { ...searching, workflowRunId: "run-again" };
  await deliver(
    ...started(again, [deduplicate]),
    stageStarted(again, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s3",
    }),
    stageEnded(again, {
      part: "deduplicate",
      stage: "Deduplicate",
      stepId: "s3",
      status: "succeeded",
    }),
    runEnded(again, "succeeded"),
  );
  expect(stages()).toEqual([
    ["Find job ads", "Done"],
    ["deduplicate", "Done"],
  ]);
  expect(status()).toBe("Done");
  expect(runButtons()).toEqual([]);
});

test("a run that started from a later stage of a part shows the stages before it as done", async () => {
  const cv: WorkflowDescription = {
    id: "cv",
    parts: [
      {
        id: "tailor-cv",
        info: { name: "Tailor CV" },
        requires: [],
        stages: [
          { stage: "WriteCv", command: SESSION },
          { stage: "Compile", command: "Compile" },
        ],
      },
    ],
  };
  const compiling: Run = {
    workflowRunId: "run-cv",
    workflow: cv,
    key: "1",
    title: "CV",
  };
  server(undefined, [cv]);
  await render();
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: "run-cv",
        key: "1",
        title: "CV",
        workflow: "cv",
        parts: [{ id: "tailor-cv", requires: [] }],
        stages: [{ part: "tailor-cv", stage: "Compile" }],
        input: {},
      },
    ],
    stageStarted(compiling, {
      part: "tailor-cv",
      stage: "Compile",
      stepId: "c1",
    }),
  );
  await select("cv");
  await click(runRows()[0]!);

  expect(
    [
      ...runView().querySelectorAll('ul[aria-label="Stages: Tailor CV"] > li'),
    ].map((stage) => [
      stage.querySelector("span.st\\:truncate")?.textContent,
      stage.querySelector('[role="img"]')?.getAttribute("aria-label"),
    ]),
  ).toEqual([
    ["Write cv", "Done"],
    ["Compile", "Running"],
  ]);
});

test("Rerun on a run that waits pauses it, then starts it again in its directory", async () => {
  const fetch = server();
  await render();
  await deliver(
    [
      "WorkflowStarted",
      {
        workflowRunId: searching.workflowRunId,
        key: searching.key,
        title: searching.title,
        workflow: "search",
        ...planned(search.parts),
        input: {},
        cwd: "/target",
      },
    ],
    ...asking(searching, { part: "find-ads", stage: "FindAds" }),
  );
  await select("Search");
  await click(runRows()[0]!);

  await click(named("Rerun"));
  await settle();
  expect(payloads(fetch, "stelis.StopWorkflow")).toEqual([
    { workflowRunId: "run-search" },
  ]);
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    {
      workflow: "search",
      key: "run-search",
      title: "Search",
      input: {},
      cwd: "/target",
      from: { part: "find-ads", stage: "FindAds" },
    },
  ]);
});

test("a step whose session runs links to that session's terminal, and an exited one has no link", async () => {
  server();
  await render();
  await deliver(
    ...started(searching),
    stageStarted(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
    }),
    session("s1", "session-1"),
  );
  await select("Search");
  await click(runRows()[0]!);
  expect(named("Open session")).toBeNull();

  await terminals({ runId: "session-1", status: "running" });
  await click(named("Open session"));
  await settle();
  expect(modal()).not.toBeNull();

  await terminals({ runId: "session-1", status: "exited", reopenable: true });
  expect(named("Open session")).toBeNull();
});

const message = () => chatRoot().querySelector(".stelis-chat-workflow-message");
test("a step that waits keeps what its bot asked behind Details, with nothing to answer it there", async () => {
  server();
  await render();
  await deliver(
    ...started(searching),
    ...asking(searching, { part: "find-ads", stage: "FindAds" }),
  );
  await select("Search");
  await click(runRows()[0]!);
  await terminals({ runId: "session-run-search", status: "running" });

  expect(runButtons()).toEqual(["Rerun", "Details", "Open session"]);
  expect(runView().textContent).not.toContain("What is your notice period?");
  expect(runView().querySelector("textarea")).toBeNull();

  await click(named("Details"));
  expect(message()?.textContent).toBe("DetailsWhat is your notice period?");

  await click(message()!.querySelector('button[aria-label="Close"]'));
  await settle();
  expect(message()).toBeNull();
});

test("a step its bot was told about links to the message sent, which opens in a dialog", async () => {
  server();
  await render();
  await deliver(
    ...started(searching),
    ...asking(searching, { part: "find-ads", stage: "FindAds" }),
    [
      "ChannelOpened",
      {
        channelId: "direct-researcher",
        name: "researcher",
        bots: [{ bot: "researcher", notify: "all" }],
        direct: true,
      },
    ],
    [
      "ChannelSystemMessagePosted",
      {
        channelId: "direct-researcher",
        messageId: "notice-1",
        content:
          'Stage "Find ads" of the workflow run "Search" (`run-search`) ended its turn without finishing:\n\nWhat is your notice period?',
        mentions: ["researcher"],
        data: {
          workflowRunId: "run-search",
          workflow: "search",
          key: "run-search",
          stage: "FindAds",
          stepId: "ask-run-search",
          status: "asked",
        },
      },
    ],
  );
  await select("Search");
  await click(runRows()[0]!);

  expect(runButtons()).toEqual(["Rerun", "notified @researcher"]);
  await click(named("notified @researcher"));
  expect(message()?.textContent).toBe(
    'notified @researcherStage "Find ads" of the workflow run "Search" (run-search) ended its turn without finishing:What is your notice period?',
  );
});

test("a failed step keeps why it failed behind Details", async () => {
  server();
  await render();
  await deliver(
    ...started(searching),
    stageStarted(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
    }),
    stageEnded(searching, {
      part: "find-ads",
      stage: "FindAds",
      stepId: "s1",
      status: "failed",
      reason: "The session exited with code 1 without finishing the stage.",
    }),
    runEnded(searching, "failed"),
  );
  await select("Search");
  await click(runRows()[0]!);

  expect(runView().textContent).not.toContain("exited with code 1");
  await click(named("Details"));
  expect(message()?.textContent).toBe(
    "DetailsThe session exited with code 1 without finishing the stage.",
  );
});

const releasing: Run = {
  workflowRunId: "run-release",
  workflow: release,
  key: "1.2.0",
  title: "Release 1.2.0",
};
const built = [
  ...started(releasing),
  stageStarted(releasing, { part: "build", stage: "Build", stepId: "b1" }),
  stageEnded(releasing, {
    part: "build",
    stage: "Build",
    stepId: "b1",
    status: "succeeded",
  }),
  stageStarted(releasing, {
    part: "docs",
    stage: "WriteDocs",
    stepId: "d1",
  }),
  stageStarted(releasing, {
    part: "review",
    stage: "Review",
    stepId: "r1",
  }),
];

test("the parts that run at the same time each show as running, and the part that waits on them as not run", async () => {
  server(undefined, [release]);
  await render();
  await deliver(...built);
  await select("Release");
  await click(runRows()[0]!);

  expect(status()).toBe("2 running");
  expect(stages()).toEqual([
    ["build", "Done"],
    ["Write docs", "Running"],
    ["Review", "Running"],
    ["publish", "Not run"],
  ]);
  expect(runButtons()).toEqual(["Pause"]);

  await deliver(
    stageEnded(releasing, {
      part: "review",
      stage: "Review",
      stepId: "r1",
      status: "succeeded",
    }),
  );
  expect(status()).toBe("Write docs");
  expect(stages()).toEqual([
    ["build", "Done"],
    ["Write docs", "Running"],
    ["Review", "Done"],
    ["publish", "Not run"],
  ]);
});

test("a stage row shows the stage's label and no bot", async () => {
  server(undefined, [release]);
  await render();
  await deliver(...built);
  await select("Release");
  await click(runRows()[0]!);

  const shown = runView().querySelector('ol[aria-label$=": stages"]');
  expect(shown?.textContent).toContain("Write docs");
  expect(shown?.textContent).not.toContain("@");
});

test("a run with a step that waits and a step that works reads as waiting, and can still be paused", async () => {
  server(undefined, [release]);
  await render();
  await deliver(...built, session("d1", "session-docs"), [
    "SessionTurnEnded",
    {
      runId: "session-docs",
      sessionId: "session-docs",
      message: "Which changes count?",
    },
  ]);
  await select("Release");
  await click(runRows()[0]!);

  expect(status()).toBe("Waiting for an answer");
  expect(stages()).toEqual([
    ["build", "Done"],
    ["Write docs", "Waiting for an answer"],
    ["Review", "Running"],
    ["publish", "Not run"],
  ]);
  expect(runButtons()).toEqual(["Pause", "Details"]);
});

test("Rerun on a failed run sends the stage that failed, not the one that was stopped with it", async () => {
  const fetch = server(undefined, [release]);
  await render();
  await deliver(
    ...built,
    stageEnded(releasing, {
      part: "review",
      stage: "Review",
      stepId: "r1",
      status: "failed",
      reason: "out of tokens",
    }),
    stageEnded(releasing, {
      part: "docs",
      stage: "WriteDocs",
      stepId: "d1",
      status: "failed",
      stopped: true,
      reason: 'Stage "Review" failed.',
    }),
    runEnded(releasing, "failed"),
  );
  await select("Release");
  await click(runRows()[0]!);

  expect(status()).toBe("Review failed");
  expect(stages()).toEqual([
    ["build", "Done"],
    ["Write docs", "Not run"],
    ["Review", "Failed"],
    ["publish", "Not run"],
  ]);
  await click(named("Rerun"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toEqual([
    {
      workflow: "release",
      key: "1.2.0",
      title: "Release 1.2.0",
      input: {},
      from: { part: "review", stage: "Review" },
    },
  ]);
});

test("Rerun on a paused run sends the first stage that was stopped", async () => {
  const fetch = server(undefined, [release]);
  await render();
  const stopped = { status: "failed", stopped: true };
  await deliver(
    ...built,
    stageEnded(releasing, {
      part: "docs",
      stage: "WriteDocs",
      stepId: "d1",
      ...stopped,
    }),
    stageEnded(releasing, {
      part: "review",
      stage: "Review",
      stepId: "r1",
      ...stopped,
    }),
    runEnded(releasing, "failed", true),
  );
  await select("Release");
  await click(runRows()[0]!);

  expect(status()).toBe("Write docs paused");
  await click(named("Rerun"));
  expect(payloads(fetch, "stelis.StartWorkflow")).toMatchObject([
    { from: { part: "docs", stage: "WriteDocs" } },
  ]);
});
