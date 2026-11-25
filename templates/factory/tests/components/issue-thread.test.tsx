import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StelisProvider } from "stelisjs/react";
import { app, dispatch } from "stelisjs/testing";
import { afterEach, expect, test } from "vitest";
import { CreateIssue, WriteIssue } from "../../commands/commands.ts";
import { App } from "../../ui/factory/App.tsx";
import { StoreProvider } from "../../ui/factory/store.ts";
import { setupFactory } from "../app.ts";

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
  chatOf(panel)?.querySelector('[role="log"]')?.textContent ?? "";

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

async function openIssue(issueNum: number) {
  await click(await waitFor(() => issueRow(issueNum)));
  await waitFor(() => logOf(issueThread()).includes(`Issue #${issueNum}`));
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

const replied = () => {
  const link = chatOf(factoryChat())?.querySelector(".stelis-chat-replies");
  return link?.textContent === "2 replies" && link;
};

test("an opened issue shows its header, its tabs with their body and its thread chat from top to bottom", async () => {
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(WriteIssue, {
    issueNum,
    title: "Add a log",
    prompt: "Log it.",
  });
  await openPage();
  await openIssue(issueNum);

  const thread = issueThread()!;
  const column = thread.parentElement!;
  const [header, steps, body] = column.children;
  expect([...column.classList]).toContain("flex-col");
  expect(column.lastElementChild).toBe(thread);
  expect(header!.querySelector("h2")?.textContent).toBe("Add a log");
  expect(buttonStarting("Start")?.closest("header")).toBe(header);
  expect(steps!.matches('nav[aria-label="Steps"]')).toBe(true);
  expect(
    body!.querySelector<HTMLInputElement>('input[aria-label="Title"]')?.value,
  ).toBe("Add a log");
  expect(chatOf(thread)!.querySelector("textarea")).not.toBeNull();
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
  await waitFor(() => logOf(issueThread()).includes("Issue #1"));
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
  expect(logOf(issueThread())).toContain("Issue #2");
});
