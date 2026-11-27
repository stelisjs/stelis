import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { sh } from "stelisjs";
import { StelisProvider } from "stelisjs/react";
import { app, bots, dispatch, steps } from "stelisjs/testing";
import { afterEach, expect, test } from "vitest";
import { stelisBot } from "../../bots/stelis.ts";
import { factory } from "../../factory.config.ts";
import {
  CreateIssue,
  GetIssue,
  ListIssues,
  StartIssue,
  WriteIssue,
} from "../../commands/commands.ts";
import { App } from "../../ui/factory/App.tsx";
import { StoreProvider } from "../../ui/factory/store.ts";
import { setupFactory } from "../app.ts";
import { exiting, passing, type Script } from "../steps.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

setupFactory();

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

const factoryChat = () =>
  container.querySelector('aside[aria-label="Stelis chat"]');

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

const shownThread = () =>
  factoryChat()?.querySelector(
    '[aria-label="Conversation"] [aria-pressed="true"]',
  )?.textContent;

const buttonStarting = (text: string) =>
  [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.startsWith(text),
  );

const issueRow = (issueNum: number) =>
  [...container.querySelectorAll('aside[aria-label="Issues"] li button')].find(
    (button) =>
      [...button.querySelectorAll("span")].some(
        (span) => span.textContent === `#${issueNum}`,
      ),
  );

const openedIssue = () =>
  container.querySelector("main header")?.textContent ?? "";

const card = (label: string) =>
  issueThread()?.querySelector(`section[aria-label="${label}"]`);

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

const isOpen = (label: string) =>
  card(label)?.querySelector("button")?.getAttribute("aria-expanded") ===
  "true";

function timeline() {
  const chat = issueThread()!.querySelector("stelis-chat")!;
  const log = chat.shadowRoot!.querySelector('[role="log"]')!;
  return [...log.children].map((entry) => {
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

async function writeIssue() {
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(WriteIssue, {
    issueNum,
    title: "Add a log",
    prompt: "Log it.",
  });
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

const cardLines = (label: string) =>
  stepLines(card(label)?.querySelectorAll('[data-slot="trace-line"]'));

const chatLines = () =>
  stepLines(
    chatOf(factoryChat())?.querySelectorAll(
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

const replied = () => {
  const link = chatOf(factoryChat())?.querySelector(".stelis-chat-replies");
  return link?.textContent === "2 replies" && link;
};

test("an issue that has not started shows its header, then the issue card and the composer", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);

  const thread = issueThread()!;
  const shown = thread.parentElement!;
  const column = shown.parentElement!;
  const header = column.querySelector("header")!;
  expect([...column.children]).toEqual([
    header,
    column.querySelector('[role="tablist"]'),
    shown,
  ]);
  expect(timeline()).toEqual(["Issue"]);
  expect(isOpen("Issue")).toBe(true);
  const issue = card("Issue")!;
  expect(
    issue.querySelector<HTMLInputElement>('input[aria-label="Title"]')?.value,
  ).toBe("Add a log");
  expect(buttonStarting("Start")?.closest("section")).toBe(issue);
  expect(chatOf(thread)!.querySelector("textarea")).not.toBeNull();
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

test("the stage that runs is an open card, and a card collapses to its header line and opens again", async () => {
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );

  await waitFor(() => card("Setup"));
  expect(timeline()).toEqual(["Issue", "Setup"]);
  expect(isOpen("Setup")).toBe(true);
  expect(isOpen("Issue")).toBe(false);
  expect(card("Setup")!.textContent).toContain("running");

  await click(card("Setup")!.querySelector("button")!);
  expect(isOpen("Setup")).toBe(false);
  expect(card("Setup")!.children).toHaveLength(1);
  await click(card("Setup")!.querySelector("button")!);
  expect(isOpen("Setup")).toBe(true);

  await click(card("Issue")!.querySelector("button")!);
  expect(card("Issue")!.textContent).toContain("Log it.");
});

test("stages and messages show in the order they came, and the stage that waits is approved from its card", async () => {
  steps(passing());
  const issueNum = await writeIssue();
  await openPage();
  await openIssue(issueNum);
  await send(issueThread, "Start it.");
  await waitFor(() => logOf(issueThread()).includes("Done."));
  await act(() =>
    dispatch(StartIssue, { issueNum, scenario: "implement-simplify" }),
  );

  const ran = [
    "Issue",
    "Start it.",
    "Done.",
    ...["Setup", "Implement", "Simplify", "Format", "Lint", "Test"].flatMap(
      (stage) => [stage, `${stage} succeeded`],
    ),
    "Commit",
    "Commit succeeded, waiting for your approval",
  ];
  await waitFor(() => timeline().join() === ran.join());
  expect(isOpen("Commit")).toBe(true);
  expect(isOpen("Test")).toBe(false);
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

  await click(await waitFor(replied));
  await waitFor(() => logOf(factoryChat()).includes("Commit started"));
  expect(factoryChat()!.querySelector("section")).toBeNull();

  await click(
    [...card("Commit")!.querySelectorAll("button")].find(
      (button) => button.textContent === "Approve",
    )!,
  );
  await waitFor(() => issueRow(issueNum)?.textContent?.includes("merged"));
  await waitFor(
    () => timeline().join() === [...ran, "Merge", "Merge succeeded"].join(),
  );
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

test("a message sent in the issue or in its thread in the factory chat shows in both", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  await openPage();
  await openIssue(issueNum);

  await send(issueThread, "Rename it.");
  const replies = await waitFor(replied);
  expect(logOf(issueThread())).toContain("Rename it.");
  expect(logOf(factoryChat())).not.toContain("Rename it.");

  await click(replies);
  await waitFor(() => logOf(factoryChat()).includes("Rename it."));

  await send(factoryChat, "Add a test.");
  await waitFor(() => logOf(issueThread()).includes("Add a test."));
});

test("the factory chat opens a thread only from its replies link", async () => {
  await openPage();
  await click(await waitFor(() => buttonStarting("write it yourself")));
  await waitFor(() => card("Issue"));
  expect(shownThread()).toBeUndefined();

  await send(issueThread, "Rename it.");
  await waitFor(replied);
  expect(shownThread()).toBeUndefined();

  const second = await act(() => dispatch(CreateIssue, {}));
  await openIssue(second.issueNum);
  expect(shownThread()).toBeUndefined();
  expect(logOf(factoryChat())).not.toContain("Rename it.");

  await click(await waitFor(replied));
  await waitFor(() => shownThread() === "#1 thread");
  await waitFor(() => logOf(factoryChat()).includes("Rename it."));
  expect(openedIssue()).toContain("#2");
});

test("the tools of a bot turn show as one summary row in the factory chat that opens to a line per tool, and a failed tool marks both", async () => {
  bots({
    [stelisBot.id]: async (session) => {
      await session.tool(ListIssues, {});
      await session.tool(GetIssue, { issueNum: 99 }).catch(() => undefined);
      await session.say("Done.");
    },
  });
  await openPage();
  await send(factoryChat, "What is open?");
  await waitFor(() => logOf(factoryChat()).includes("Done."));

  const summary = () =>
    chatOf(factoryChat())!.querySelector(
      '.stelis-chat-tools [data-slot="trace-collapsible-trigger"]',
    );
  const status = (line: Element | null | undefined) =>
    line?.getAttribute("data-status") ?? undefined;
  await waitFor(() => summary()?.getAttribute("aria-expanded") === "false");
  expect(
    chatOf(factoryChat())!.querySelectorAll(".stelis-chat-tools"),
  ).toHaveLength(1);
  expect(summary()!.textContent).toBe("Ran 2 tools");
  expect(status(summary()!.querySelector('[data-slot="trace-line"]'))).toBe(
    "error",
  );

  await click(summary()!);
  expect(summary()!.getAttribute("aria-expanded")).toBe("true");
  expect(
    [
      ...chatOf(factoryChat())!.querySelectorAll(
        '.stelis-chat-tools [data-slot="trace-collapsible-content"] [data-slot="trace-line"]',
      ),
    ].map((line) => [line.textContent, status(line)]),
  ).toEqual([
    ["Ran ListIssues", undefined],
    ["Failed to run GetIssue", "error"],
  ]);
});

test("each step of a stage is a closed line in its card: running, then ran with the last lines of its output, and failed with its error and output", async () => {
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
      title: "Running pnpm install && pnpm build",
      status: "running",
      open: false,
    },
  ]);
  expect(lineTrigger("Setup")).toBeNull();

  const built = Array.from({ length: 30 }, (_, at) => `built ${at + 1}`);
  await act(async () => finishSetup({ exitCode: 0, output: built.join("\n") }));
  await waitFor(() => cardLines("Lint")[0]?.status === "error");
  expect(cardLines("Lint")).toEqual([
    { title: `Failed: ${lintFailure[0]}`, status: "error", open: false },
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

  await click(card("Setup")!.querySelector("button")!);
  expect(cardLines("Setup")).toEqual([
    {
      title: "Ran pnpm install && pnpm build",
      status: undefined,
      open: false,
    },
  ]);
  await click(lineTrigger("Setup")!);
  expect(lineDetail("Setup")).toEqual({
    error: undefined,
    output: built.slice(-20).map((text) => ({ text, muted: false })),
  });

  await click(card("Implement")!.querySelector("button")!);
  expect(cardLines("Implement")).toEqual([
    { title: "Ran the Implement session", status: undefined, open: false },
  ]);
});

test("the steps of work started from the factory chat are lines in that chat: running, then ran, and failed with the first line of the error", async () => {
  const finishSetup = holdingSetup(
    passing([/vp check/, lintFailure.join("\n")]),
  );
  const issueNum = await writeIssue();
  bots({
    [stelisBot.id]: async (session) => {
      await session.tool(StartIssue, {
        issueNum,
        scenario: "implement-simplify",
      });
      await session.say("Started.");
    },
  });
  await openPage();
  await send(factoryChat, "Start it.");

  await waitFor(() => chatLines().length === 1);
  expect(chatLines()).toEqual([
    {
      title: "Running pnpm install && pnpm build",
      status: "running",
      open: false,
    },
  ]);

  await act(async () => finishSetup({ exitCode: 0, output: "" }));
  await waitFor(() => chatLines().at(-1)?.status === "error");
  expect(chatLines()).toEqual([
    {
      title: "Ran pnpm install && pnpm build",
      status: undefined,
      open: false,
    },
    { title: "Ran the Implement session", status: undefined, open: false },
    { title: "Ran the Simplify session", status: undefined, open: false },
    { title: "Ran pnpm format", status: undefined, open: false },
    { title: `Failed: ${lintFailure[0]}`, status: "error", open: false },
  ]);
});
