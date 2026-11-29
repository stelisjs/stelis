import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { sh } from "stelisjs";
import { StelisProvider } from "stelisjs/react";
import { app, bots, dispatch, steps } from "stelisjs/testing";
import { afterEach, beforeEach, expect, test } from "vitest";
import { projectManager } from "../../bots/projectManager.ts";
import { factory } from "../../factory.config.ts";
import {
  CreateIssue,
  GetIssue,
  Lint,
  ListIssues,
  StartIssue,
  SuggestIssue,
  SuggestIssueUpdate,
  WriteIssue,
} from "../../commands/commands.ts";
import { App } from "../../ui/factory/App.tsx";
import { StoreProvider } from "../../ui/factory/store.ts";
import { setupFactory } from "../app.ts";
import { testProject } from "../project.ts";
import { exiting, passing, type Script } from "../steps.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

setupFactory();
beforeEach(() => {
  Object.assign(factory, testProject());
});

let root: Root | undefined;
let container: HTMLElement;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function openPage() {
  const { url } = await app().serve();
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <StelisProvider url={url}>
        <StoreProvider>
          <App />
        </StoreProvider>
      </StelisProvider>,
    );
  });
}

async function waitFor<Found>(
  find: () => Found | null | undefined | false,
): Promise<Found> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const found = find();
    if (found) {
      return found;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${find}`);
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
}

async function click(target: Element) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
  });
}

const projectManagerChat = () =>
  container.querySelector('section[aria-label="Project manager"]');

const issueThread = () =>
  container.querySelector('section[aria-label="Issue thread"]');

const chatOf = (panel: Element | null) =>
  panel?.querySelector("stelis-chat")?.shadowRoot;

const logOf = (panel: Element | null) =>
  [
    panel?.querySelector("stelis-chat"),
    chatOf(panel)?.querySelector('[role="log"]'),
  ]
    .map((part) => part?.textContent ?? "")
    .join("");

const buttonStarting = (text: string) =>
  [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.startsWith(text),
  );

const issueList = () => container.querySelector('aside[aria-label="Issues"]');

const newIssueButton = () =>
  issueList()?.querySelector<HTMLButtonElement>(
    'button[aria-label="New issue"]',
  );

const issueRow = (issueNum: number) =>
  [...container.querySelectorAll('aside[aria-label="Issues"] li button')].find(
    (button) =>
      [...button.querySelectorAll("span")].some(
        (span) => span.textContent === `#${issueNum}`,
      ),
  );

const openedIssue = () =>
  container.querySelector("main header h2")?.textContent ?? "";

const groups = (label: string) => [
  ...(issueThread()?.querySelectorAll(`section[aria-label="${label}"]`) ?? []),
];

const card = (label: string) => groups(label)[0];

const tabs = () => [...container.querySelectorAll('main [role="tab"]')];

const tab = (name: string) =>
  tabs().find(({ textContent }) => textContent === name);

function panel(name: string) {
  const id = tab(name)?.id;
  return [...container.querySelectorAll('main [role="tabpanel"]')].find(
    (each) =>
      each.getAttribute("aria-labelledby") === id &&
      !each.hasAttribute("hidden"),
  );
}

async function openTab(name: string) {
  await click(tab(name)!);
  return waitFor(() => panel(name));
}

const stepsBox = () => container.querySelector('aside[aria-label="Steps"]');

const stepRows = () =>
  [...(stepsBox()?.querySelectorAll("li") ?? [])].map((row) => {
    const [mark, name] = row.children;
    return {
      name: name?.textContent,
      mark: mark?.getAttribute("aria-label"),
      current: row.getAttribute("aria-current") === "step",
    };
  });

const stepMarks = () => stepRows().map(({ name, mark }) => [name, mark]);

const statusInList = (issueNum: number) =>
  issueRow(issueNum)?.textContent ?? "";

function timeline() {
  const chat = issueThread()!.querySelector("stelis-chat")!;
  const log = chat.shadowRoot!.querySelector('[role="log"]')!;
  const rows = [...log.children].flatMap((row) =>
    row.classList.contains("stelis-chat-turn")
      ? [...row.querySelector(".stelis-chat-turn-body")!.children]
      : [row],
  );
  return rows.map((entry) => {
    if (entry.localName !== "slot") {
      return entry.textContent;
    }
    const drawn = chat.querySelector(`[slot="${entry.getAttribute("name")}"]`);
    return (
      drawn?.querySelector("section")?.getAttribute("aria-label") ??
      drawn?.querySelector("p")?.textContent
    );
  });
}

async function openIssue(issueNum: number) {
  await click(await waitFor(() => issueRow(issueNum)));
  await waitFor(() => openedIssue().includes(`#${issueNum}`) && card("Issue"));
}

async function writeIssue(prompt = "Log it.") {
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(WriteIssue, { issueNum, title: "Add a log", prompt });
  return issueNum;
}

async function send(panel: () => Element | null, text: string) {
  const textarea = chatOf(panel())!.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(textarea),
      "value",
    )!.set!.call(textarea, text);
    textarea.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
  });
  const ready = await waitFor(() =>
    chatOf(panel())?.querySelector('button[type="submit"]:not([disabled])'),
  );
  await act(async () => {
    ready.closest("form")!.dispatchEvent(
      new Event("submit", {
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    );
  });
}

function holdingSetup(others: Script) {
  let finish!: (exit: Record<string, unknown>) => void;
  const held = new Promise<Record<string, unknown>>((resolve) => {
    finish = resolve;
  });
  steps((step) => (/pnpm install/.test(step.command) ? held : others(step)));
  return finish;
}

const lintFailure = [
  "TypeError: Cannot read properties of undefined (reading 'rules')",
  "    at lint (scripts/lint.ts:12:5)",
  "    at run (node_modules/vite-plus/dist/cli.js:88:3)",
];

const stepLines = (lines: Iterable<Element> | undefined) =>
  [...(lines ?? [])].map((line) => ({
    title: line.textContent,
    status: line.getAttribute("data-status") ?? undefined,
    open: line.closest("button")?.getAttribute("aria-expanded") === "true",
  }));

const linesIn = (group: Element | undefined) =>
  stepLines(group?.querySelectorAll('[data-slot="trace-line"]'));

const cardLines = (label: string) => linesIn(card(label));

const chatLines = () =>
  stepLines(
    chatOf(projectManagerChat())?.querySelectorAll(
      '.stelis-chat-step [data-slot="trace-line"]',
    ),
  );

const lineTrigger = (label: string) =>
  card(label)!.querySelector('[data-slot="trace-collapsible-trigger"]');

const lineDetail = (label: string) => {
  const detail = card(label)!.querySelector(
    '[data-slot="trace-collapsible-content"]',
  );
  return {
    error: detail?.querySelector("p")?.textContent,
    output: [...(detail?.querySelectorAll("li") ?? [])].map((row) => ({
      text: row.textContent,
      muted: !row.className.includes("text-foreground"),
    })),
  };
};

const textInputs = (within: Element) =>
  [
    ...within.querySelectorAll(
      "textarea, input[placeholder], input[aria-label]",
    ),
  ].filter((input) => input.closest('[aria-label="Tags"]') === null);

const sendButton = () =>
  chatOf(issueThread())?.querySelector('button[type="submit"]')?.textContent;

const startRow = () => card("Issue")?.nextElementSibling;

test("an issue that has not started shows its header, the tabs, then the issue card with its title and text as read-only content, the composer, and no steps box", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);

  const thread = issueThread()!;
  const shown = thread.parentElement!;
  const column = shown.parentElement!;
  const header = column.querySelector("header")!;
  expect([...column.children]).toEqual([header, shown]);
  expect(header.querySelector('[role="tablist"]')).not.toBeNull();
  expect(timeline()).toEqual(["Issue"]);
  const issue = card("Issue")!;
  expect(issue.querySelector("header")).toBeNull();
  expect(textInputs(issue)).toHaveLength(0);
  expect(issue.querySelector("h3")?.textContent).toBe("Add a log");
  expect(issue.querySelector("p")?.textContent).toBe("Log it.");
  expect(issue.contains(buttonStarting("Start")!)).toBe(false);
  expect(startRow()!.contains(buttonStarting("Start")!)).toBe(true);
  expect(startRow()!.querySelector('[aria-label="Scenario"]')).not.toBeNull();
  expect(chatOf(thread)!.querySelector("textarea")).not.toBeNull();

  expect(stepsBox()).toBeNull();
  expect(chatOf(thread)!.querySelector(".stelis-chat-aside")).toBeNull();
});

test("the steps box shows once the issue starts", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  expect(stepsBox()).toBeNull();

  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => stepsBox());
  const thread = issueThread()!;
  const scroller =
    chatOf(thread)!.querySelector('[role="log"]')!.parentElement!;
  expect(
    scroller.querySelector(
      `slot[name="${stepsBox()!.parentElement!.getAttribute("slot")}"]`,
    ),
  ).not.toBeNull();
});

test("one click on the plus icon opens the project manager's direct message and creates no issue, and closing it opens none", async () => {
  await openPage();
  const plus = await waitFor(newIssueButton);
  expect(plus.textContent).toBe("");
  expect(plus.querySelector("svg")).not.toBeNull();
  expect(issueList()!.textContent).not.toMatch(/new issue|write it yourself/i);

  await click(plus);
  await waitFor(projectManagerChat);
  expect(openedIssue()).toBe("Project manager");
  expect(location.pathname).toBe("/issue/new");
  expect(
    container.querySelector('main button[aria-label="Delete"]'),
  ).toBeNull();

  await click(container.querySelector('main button[aria-label="Close"]')!);
  await waitFor(() => !projectManagerChat());
  expect(container.querySelector("main")?.textContent).toContain(
    "No issue opened",
  );
  expect((await dispatch(ListIssues, {})).issues).toEqual([]);
});

const suggestion = () =>
  projectManagerChat()?.querySelector('section[aria-label="Suggestion"]');

const buttonIn = (within: Element | null | undefined, text: string) =>
  [...(within?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === text,
  );

async function openProjectManager() {
  await click(await waitFor(newIssueButton));
  await waitFor(projectManagerChat);
}

test("an issue the project manager suggests is a card with its title and text, and Approve creates it and links to it", async () => {
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(SuggestIssue, {
        title: "Add a log",
        prompt: "Log **every** call.",
      });
      await session.say("Suggested.");
    },
  });
  await openPage();
  await openProjectManager();
  await send(projectManagerChat, "Log every call.");
  await waitFor(() => logOf(projectManagerChat()).includes("Suggested."));

  const card = await waitFor(suggestion);
  expect(card.querySelector("p")?.textContent).toBe("New issue");
  expect(card.querySelector("h3")?.textContent).toBe("Add a log");
  expect(card.querySelector("strong")?.textContent).toBe("every");
  expect((await dispatch(ListIssues, {})).issues).toEqual([]);

  await click(buttonIn(card, "Approve")!);
  const created = await waitFor(() => buttonIn(suggestion(), "Created #1"));
  expect(await dispatch(GetIssue, { issueNum: 1 })).toMatchObject({
    title: "Add a log",
    text: "Log **every** call.",
  });

  await click(created);
  await waitFor(() => openedIssue() === "Add a log #1");
});

test("an update the project manager suggests names the issue and shows the new title, and Approve writes it into the issue", async () => {
  const issueNum = await writeIssue();
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(SuggestIssueUpdate, {
        issueNum,
        title: "Add two logs",
      });
      await session.say("Suggested.");
    },
  });
  await openPage();
  await openProjectManager();
  await send(projectManagerChat, "Make it two logs.");

  const card = await waitFor(suggestion);
  expect(card.querySelector("p")?.textContent).toBe(
    `Update to #${issueNum} · Add a log`,
  );
  expect(card.querySelector("h3")?.textContent).toBe("Add two logs");

  await click(buttonIn(card, "Approve")!);
  await waitFor(() => buttonIn(suggestion(), `Updated #${issueNum}`));
  expect(await dispatch(GetIssue, { issueNum })).toMatchObject({
    title: "Add two logs",
    text: "Log it.",
  });
});

test("the send button says Write an issue on an empty issue, Update an issue once it is written, and Send once it starts", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  await openPage();
  await openIssue(issueNum);
  await waitFor(() => sendButton() === "Write an issue");

  await act(() =>
    dispatch(WriteIssue, { issueNum, title: "Add a log", prompt: "Log it." }),
  );
  await waitFor(() => sendButton() === "Update an issue");

  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => stepsBox());
  await waitFor(() => sendButton()?.toLowerCase() === "send");
});

test("the issue card looks the same before and after start, with the start row below it only before", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  const before = card("Issue")!.outerHTML;
  expect(startRow()!.querySelector('[aria-label="Scenario"]')).not.toBeNull();

  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => stepsBox());
  expect(card("Issue")!.outerHTML).toBe(before);
  expect(buttonStarting("Start")).toBeUndefined();
  expect(container.querySelector('[aria-label="Scenario"]')).toBeNull();
});

test("once the issue starts, the messages that wrote it leave the timeline", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(WriteIssue, {
        issueNum,
        title: "Add a log",
        prompt: "Log every call.",
      });
      await session.say("Written.");
    },
  });
  await openPage();
  await openIssue(issueNum);
  await send(issueThread, "Log every call.");
  await waitFor(() => logOf(issueThread()).includes("Written."));
  expect(timeline()).toContain("Written.");

  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => cardLines("Setup").length === 1);
  expect(timeline()).toEqual(["Issue", "Setup"]);
});

test("an empty issue shows the placeholder and no input for its title or text, and shows the title and text once the bot writes it from the issue chat", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(WriteIssue, {
        issueNum,
        title: "Add a log",
        prompt: "Log **every** call.",
      });
      await session.say("Written.");
    },
  });
  await openPage();
  await openIssue(issueNum);

  const issue = () => card("Issue")!;
  expect(issue().querySelector("p")?.textContent).toBe(
    "Describe the issue in the chat.",
  );
  expect(textInputs(issue())).toHaveLength(0);
  expect(issue().querySelector("h3")).toBeNull();

  await send(issueThread, "Log every call.");
  await waitFor(() => issue().querySelector("h3")?.textContent === "Add a log");
  expect(issue().querySelector("strong")?.textContent).toBe("every");
  expect(issue().textContent).not.toContain("Describe the issue in the chat.");
  expect(textInputs(issue())).toHaveLength(0);
  expect(openedIssue()).toBe(`Add a log #${issueNum}`);
});

test("the header shows the title, then the issue number in the muted colour, and no status", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);

  expect(openedIssue()).toBe(`Add a log #${issueNum}`);
  const [title, number] = container.querySelectorAll("main header h2 span");
  expect(title?.textContent).toBe("Add a log");
  expect(title?.classList.contains("text-muted-foreground")).toBe(false);
  expect(number?.textContent).toBe(`#${issueNum}`);
  expect(number?.classList.contains("text-muted-foreground")).toBe(true);
});

test("a started issue shows its text as markdown in the issue card, and the stage that runs as its lines alone, named after the stage", async () => {
  const issueNum = await writeIssue(
    "# Why\n\nLog **every** call:\n\n- to `stdout`\n- once",
  );
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );

  await waitFor(() => cardLines("Setup").length === 1);
  expect(timeline()).toEqual(["Issue", "Setup"]);
  const issue = card("Issue")!;
  expect(textInputs(issue)).toHaveLength(0);
  expect(statusInList(issueNum)).toContain("running Setup");
  expect(
    [...issue.querySelectorAll("h3")].map((heading) => heading.textContent),
  ).toEqual(["Add a log", "Why"]);
  expect(issue.querySelector("strong")?.textContent).toBe("every");
  expect(
    [...issue.querySelectorAll("li")].map((item) => item.textContent),
  ).toEqual(["to stdout", "once"]);
  expect(issue.querySelector("li code")?.textContent).toBe("stdout");

  const setup = card("Setup")!;
  expect(setup.textContent).toBe("Setup: pnpm install && pnpm build");
  expect(setup.querySelector("h3")).toBeNull();
  expect(
    [...setup.querySelectorAll("button")].filter(
      (button) => button.dataset.slot !== "trace-collapsible-trigger",
    ),
  ).toEqual([]);
});

test("run groups and messages show in the order they came, the stage that waits is approved from its group, and a run that ran nothing leaves no group", async () => {
  steps(passing());
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => card("Commit"));
  await send(issueThread, "Is it ready?");
  await waitFor(() => logOf(issueThread()).includes("Done."));

  const ran = [
    "Issue",
    "Setup",
    "Implement",
    "Simplify",
    "Format",
    "Lint",
    "Test",
    "Commit",
    "Is it ready?",
    "Done.",
  ];
  await waitFor(() => timeline().join() === ran.join());
  const actions = [...card("Commit")!.querySelectorAll("button")].map(
    (button) => button.textContent,
  );
  expect(actions).toContain("Approve");
  expect(actions).not.toContain("Open in VS Code");
  expect(card("Commit")!.textContent).not.toContain("Changed files");

  const files = await openTab("Files");
  await waitFor(() => files.textContent?.includes("Changed files (0)"));
  expect(files.textContent).toContain("No changes against the main branch.");
  expect(buttonStarting("Open in VS Code")).toBeDefined();
  await openTab("Timeline");

  await click(
    [...card("Commit")!.querySelectorAll("button")].find(
      (button) => button.textContent === "Approve",
    )!,
  );
  await waitFor(() => issueRow(issueNum)?.textContent?.includes("merged"));
  await waitFor(
    () =>
      timeline().join() ===
      [...ran.filter((drawn) => drawn !== "Commit"), "Merge"].join(),
  );
  await waitFor(() => stepMarks().every(([, mark]) => mark === "done"));
});

test("a stage that runs again is a new group at its place in time and one row of the steps box", async () => {
  steps(passing([/vp check/, lintFailure.join("\n")]));
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-opus" }),
  );
  const failed = ["Issue", "Setup", "Implement", "Format", "Lint"];
  await waitFor(() => timeline().join() === failed.join());
  await waitFor(() => cardLines("Lint")[0]?.status === "error");

  await act(() => dispatch(Lint, { issueNum }));
  await waitFor(
    () => timeline().join() === [...failed, "Lint", "Test", "Commit"].join(),
  );
  await waitFor(() =>
    statusInList(issueNum).includes("waiting for your approval"),
  );

  expect(groups("Lint").map((group) => linesIn(group))).toEqual([
    [{ title: `Lint failed: ${lintFailure[0]}`, status: "error", open: false }],
    [
      {
        title:
          "Lint: pnpm exec vp check --fix --quiet && pnpm exec tsc -p stelis/tsconfig.core.json",
        status: undefined,
        open: false,
      },
    ],
  ]);
  expect(stepMarks()).toEqual([
    ["Setup", "done"],
    ["Implement", "done"],
    ["Format", "done"],
    ["Lint", "done"],
    ["Test", "done"],
    ["Commit", "done"],
    ["Merge", "not run"],
  ]);
});

test("the steps box follows the issue: the stage that runs is highlighted, a finished stage is done, a failed one is failed and the ones after it have not run", async () => {
  const finishSetup = holdingSetup(
    passing([/vp check/, lintFailure.join("\n")]),
  );
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-opus" }),
  );

  await waitFor(() => stepRows()[0]?.mark === "running");
  expect(stepsBox()!.querySelector("h3")?.textContent).toBe("Steps (7)");
  expect(stepRows()).toEqual(
    [
      ["Setup", "running"],
      ["Implement", "not run"],
      ["Format", "not run"],
      ["Lint", "not run"],
      ["Test", "not run"],
      ["Commit", "not run"],
      ["Merge", "not run"],
    ].map(([name, mark]) => ({ name, mark, current: mark === "running" })),
  );
  expect(stepsBox()!.textContent).toBe(
    "Steps (7)1Setup2Implement3Format4Lint5Test6Commit7Merge",
  );

  await act(async () => finishSetup({ exitCode: 0, output: "" }));
  await waitFor(() => stepRows()[3]?.mark === "failed");
  expect(stepMarks()).toEqual([
    ["Setup", "done"],
    ["Implement", "done"],
    ["Format", "done"],
    ["Lint", "failed"],
    ["Test", "not run"],
    ["Commit", "not run"],
    ["Merge", "not run"],
  ]);
  expect(stepRows().some(({ current }) => current)).toBe(false);
});

test("an opened issue shows the tabs Timeline, Files and Preview with Timeline selected, and Preview shows a placeholder", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);

  expect(
    tabs().map((each) => [
      each.textContent,
      each.getAttribute("aria-selected"),
    ]),
  ).toEqual([
    ["Timeline", "true"],
    ["Files", "false"],
    ["Preview", "false"],
  ]);
  expect(panel("Timeline")).toBe(issueThread()!.parentElement);

  const preview = await openTab("Preview");
  expect(preview.textContent).toBe("The preview is not here yet.");
  expect(tab("Preview")!.getAttribute("aria-selected")).toBe("true");
  await waitFor(() => panel("Timeline") === undefined);
});

test("the Files tab of an issue that has not started says so and has no Open in VS Code button", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);

  const files = await openTab("Files");
  expect(files.textContent).toBe(
    "This issue has not started, so it has no changes.",
  );
  expect(buttonStarting("Open in VS Code")).toBeUndefined();
});

test("the Files tab of a running issue shows its changed files and their diff, reads them again on Refresh, and opens the worktree in VS Code", async () => {
  const opened = exiting(/^code /, 0);
  const ran: string[] = [];
  steps((step) => {
    ran.push(step.command);
    return opened(step);
  });
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );
  await waitFor(() => card("Setup"));
  const worktree = join(factory.worktreeRoot, `${issueNum}-add-a-log`);
  writeFileSync(join(worktree, "README.md"), "# app\n\nA log.\n");

  const files = await openTab("Files");
  await waitFor(() => files.textContent?.includes("Changed files (1)"));
  expect(files.querySelector("summary")?.textContent).toBe("README.md");
  expect(files.querySelector("pre")?.textContent).toContain("+A log.");

  writeFileSync(join(worktree, "README.md"), "# app\n\nTwo logs.\n");
  await click(files.querySelector('button[aria-label="Refresh"]')!);
  await waitFor(() =>
    files.querySelector("pre")?.textContent?.includes("+Two logs."),
  );

  await click(buttonStarting("Open in VS Code")!);
  await waitFor(() => ran.includes(sh`code ${worktree}`));
});

test("the opened issue is the current row of the list and no issue leaves an empty state", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  await openPage();
  await waitFor(() => issueRow(issueNum));
  expect(container.querySelector("main")?.textContent).toContain(
    "No issue opened",
  );

  await openIssue(issueNum);
  expect(issueRow(issueNum)?.getAttribute("aria-current")).toBe("page");
  expect(container.querySelector("main")?.textContent).not.toContain(
    "No issue opened",
  );
});

test("the tools of a bot turn show as one summary row in the project manager's direct message that opens to a line per tool, and a failed tool marks both", async () => {
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(ListIssues, {});
      await session.tool(GetIssue, { issueNum: 99 }).catch(() => undefined);
      await session.say("Done.");
    },
  });
  await openPage();
  await openProjectManager();
  await send(projectManagerChat, "What is open?");
  await waitFor(() => logOf(projectManagerChat()).includes("Done."));

  const summary = () =>
    chatOf(projectManagerChat())!.querySelector(
      '.stelis-chat-tools [data-slot="trace-collapsible-trigger"]',
    );
  const status = (line: Element | null | undefined) =>
    line?.getAttribute("data-status") ?? undefined;
  await waitFor(() => summary()?.getAttribute("aria-expanded") === "false");
  expect(
    chatOf(projectManagerChat())!.querySelectorAll(".stelis-chat-tools"),
  ).toHaveLength(1);
  expect(summary()!.textContent).toBe("Ran 2 tools");
  expect(status(summary()!.querySelector('[data-slot="trace-line"]'))).toBe(
    "error",
  );

  await click(summary()!);
  expect(summary()!.getAttribute("aria-expanded")).toBe("true");
  expect(
    [
      ...chatOf(projectManagerChat())!.querySelectorAll(
        '.stelis-chat-tools [data-slot="trace-collapsible-content"] [data-slot="trace-line"]',
      ),
    ].map((line) => [line.textContent, status(line)]),
  ).toEqual([
    ["Ran ListIssues", undefined],
    ["Failed to run GetIssue", "error"],
  ]);
});

test("in the issue chat the developer's message is a bubble at the right, the bot's answer plain text at the left, no message shows a time, and the tools are one line that opens to a flat list", async () => {
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(ListIssues, {});
      await session.tool(GetIssue, { issueNum: 99 }).catch(() => undefined);
      await session.say("Done.");
    },
  });
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await send(issueThread, "What is open?");
  await waitFor(() => logOf(issueThread()).includes("Done."));

  const shown = timeline();
  expect(shown.indexOf("What is open?")).toBeGreaterThan(0);
  expect(shown.indexOf("Tools")).toBe(shown.indexOf("What is open?") + 1);
  expect(shown.indexOf("Done.")).toBe(shown.indexOf("Tools") + 1);

  const [asked, answered] = [
    ...issueThread()!.querySelector("stelis-chat")!.querySelectorAll("article"),
  ];
  expect(asked!.textContent).toBe("What is open?");
  expect(asked!.classList.contains("justify-items-end")).toBe(true);
  expect(asked!.firstElementChild!.classList.contains("bg-card")).toBe(true);
  expect(answered!.textContent).toBe("Done.");
  expect(answered!.classList.contains("justify-items-start")).toBe(true);
  for (const look of ["bg-card", "border", "rounded-2xl"]) {
    expect(answered!.firstElementChild!.classList.contains(look)).toBe(false);
  }
  expect(issueThread()!.querySelectorAll("time")).toHaveLength(0);

  expect(chatOf(issueThread())!.querySelector(".stelis-chat-tools")).toBeNull();
  const tools = issueThread()!.querySelector('section[aria-label="Tools"]')!;
  const trigger = tools.querySelector(
    '[data-slot="trace-collapsible-trigger"]',
  )!;
  expect(trigger.textContent).toBe("Ran 2 tools");
  expect(
    trigger
      .querySelector('[data-slot="trace-line"]')!
      .getAttribute("data-status"),
  ).toBe("error");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  await click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  const content = tools.querySelector(
    '[data-slot="trace-collapsible-content"]',
  )!;
  expect(
    content.querySelectorAll(
      '[data-slot="trace-collapsible"], [data-slot="trace-collapsible-trigger"]',
    ),
  ).toHaveLength(0);
  expect(
    [...content.querySelectorAll("ul > li")].map((row) => [
      row.textContent,
      row
        .querySelector('[data-slot="trace-line"]')
        ?.getAttribute("data-status") ?? undefined,
    ]),
  ).toEqual([
    ["Ran ListIssues", undefined],
    ["Failed to run GetIssue", "error"],
  ]);
});

test("in the issue chat a bot turn is one bubble with the bot's avatar and name that holds its tools and then its answer, and the developer's message stays outside it", async () => {
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(ListIssues, {});
      await session.say("Done.");
    },
  });
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await send(issueThread, "What is open?");
  await waitFor(() => logOf(issueThread()).includes("Done."));

  const chat = issueThread()!.querySelector("stelis-chat")!;
  const log = chat.shadowRoot!.querySelector('[role="log"]')!;
  const drawn = (slot: Element) =>
    chat.querySelector(`[slot="${slot.getAttribute("name")}"]`);
  const shownAs = (slot: Element) =>
    drawn(slot)?.querySelector("section")?.getAttribute("aria-label") ??
    drawn(slot)?.textContent;

  const bubbles = [...log.querySelectorAll(".stelis-chat-turn")];
  expect(bubbles).toHaveLength(1);
  const [bubble] = bubbles;
  expect(bubble!.getAttribute("aria-label")).toBe(projectManager.id);
  expect(
    bubble!.querySelector(".stelis-chat-author .stelis-chat-avatar")
      ?.textContent,
  ).toBe("PM");
  expect(
    [...bubble!.querySelectorAll(".stelis-chat-turn-body > slot")].map(shownAs),
  ).toEqual(["Tools", "Done."]);
  expect(
    [...log.children].filter((row) => row.localName === "slot").map(shownAs),
  ).toContain("What is open?");
});

test("in the issue chat the bot's answer shows its markdown formatted, its links open in a new tab, and its HTML as text", async () => {
  const answer = [
    "## Plan",
    "",
    "1. Read *the* log",
    "2. Fix it",
    "",
    "Then:",
    "",
    "- Call **once** with `--force`",
    "",
    "```",
    "<b>pnpm test</b>",
    "```",
    "",
    "See [the docs](https://example.com/docs). <script>alert(1)</script> <img src=x>",
  ].join("\n");
  bots({ [projectManager.id]: (session) => session.say(answer) });
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await send(issueThread, "What now?");
  const answered = await waitFor(
    () =>
      [
        ...issueThread()!
          .querySelector("stelis-chat")!
          .querySelectorAll("article"),
      ][1],
  );

  expect(answered.querySelector("h4")?.textContent).toBe("Plan");
  expect(
    [...answered.querySelectorAll("ol > li")].map((item) => item.textContent),
  ).toEqual(["Read the log", "Fix it"]);
  expect(answered.querySelector("ol em")?.textContent).toBe("the");
  expect(answered.querySelector("ul > li")?.textContent).toBe(
    "Call once with --force",
  );
  expect(answered.querySelector("ul strong")?.textContent).toBe("once");
  expect(answered.querySelector("ul code")?.textContent).toBe("--force");
  expect(answered.querySelector("pre > code")?.textContent).toBe(
    "<b>pnpm test</b>",
  );
  const link = answered.querySelector("a")!;
  expect(link.textContent).toBe("the docs");
  expect(link.getAttribute("href")).toBe("https://example.com/docs");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(answered.querySelector("p:last-child")?.textContent).toBe(
    "See the docs. <script>alert(1)</script> <img src=x>",
  );
  expect(answered.querySelectorAll("script, img, b")).toHaveLength(0);
});

test("each command and session of a stage run is a closed line named after its stage: running, then ended with the last lines of its output, and failed with its error and output", async () => {
  const finishSetup = holdingSetup(
    passing([/vp check/, lintFailure.join("\n")]),
  );
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );

  await waitFor(() => cardLines("Setup").length === 1);
  expect(cardLines("Setup")).toEqual([
    {
      title: "Setup: pnpm install && pnpm build",
      status: "running",
      open: false,
    },
  ]);

  const built = Array.from({ length: 30 }, (_, at) => `built ${at + 1}`);
  await act(async () => finishSetup({ exitCode: 0, output: built.join("\n") }));
  await waitFor(() => cardLines("Lint")[0]?.status === "error");
  expect(cardLines("Lint")).toEqual([
    { title: `Lint failed: ${lintFailure[0]}`, status: "error", open: false },
  ]);
  await click(lineTrigger("Lint")!);
  expect(cardLines("Lint")[0]?.open).toBe(true);
  expect(lineDetail("Lint")).toEqual({
    error: lintFailure[0],
    output: [
      { text: lintFailure[1], muted: false },
      { text: lintFailure[2], muted: true },
    ],
  });

  expect(cardLines("Setup")).toEqual([
    {
      title: "Setup: pnpm install && pnpm build",
      status: undefined,
      open: false,
    },
  ]);
  await click(lineTrigger("Setup")!);
  expect(lineDetail("Setup")).toEqual({
    error: undefined,
    output: built.slice(-20).map((text) => ({ text, muted: false })),
  });

  expect(cardLines("Implement")).toEqual([
    { title: "Implement: agent session", status: undefined, open: false },
  ]);
  await click(lineTrigger("Implement")!);
  const session = card("Implement")!.querySelector(
    '[data-slot="trace-collapsible-content"]',
  );
  expect(session?.querySelector("pre")?.textContent).toBe("Done.");
  expect(session?.querySelector("li")).toBeNull();
});

test("a click on the line of a running command opens it to the session, and Open session shows that session in place", async () => {
  holdingSetup(passing());
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );

  const trigger = await waitFor(() => lineTrigger("Setup"));
  expect(cardLines("Setup")).toEqual([
    {
      title: "Setup: pnpm install && pnpm build",
      status: "running",
      open: false,
    },
  ]);

  await click(trigger);
  expect(cardLines("Setup")[0]?.open).toBe(true);
  const open = buttonStarting("Open session")!;
  expect(open.disabled).toBe(false);

  await click(open);
  await waitFor(() => buttonStarting("Close session"));
  expect(buttonStarting("Reopen")).toBeUndefined();
  expect(window.location.pathname).toMatch(
    new RegExp(`^/issue/${issueNum}/step/[^/]+/session$`),
  );
  expect(cardLines("Setup")[0]?.status).toBe("running");
});

test("the steps of work started from the project manager's direct message are lines in the issue's timeline, and the direct message itself has none", async () => {
  const finishSetup = holdingSetup(
    passing([/vp check/, lintFailure.join("\n")]),
  );
  const issueNum = await writeIssue();
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(StartIssue, {
        issueNum,
        scenario: "implement-simplify",
      });
      await session.say("Started.");
    },
  });
  await openPage();
  await openProjectManager();
  await send(projectManagerChat, "Start it.");
  await waitFor(() => logOf(projectManagerChat()).includes("Started."));

  await openIssue(issueNum);
  await waitFor(() => cardLines("Setup")[0]?.status === "running");

  await act(async () => finishSetup({ exitCode: 0, output: "" }));
  await waitFor(() => cardLines("Lint")[0]?.status === "error");

  await openProjectManager();
  await waitFor(() => logOf(projectManagerChat()).includes("Started."));
  expect(chatLines()).toEqual([]);
});
