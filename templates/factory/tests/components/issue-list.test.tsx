import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { IssueStatus } from "../../events/schema.ts";
import type { Issue } from "../../projections/issues.ts";
import { IssueList } from "../../ui/factory/IssueList.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const issueOf = (issueNum: number, status: IssueStatus): Issue => ({
  issueNum,
  status,
  createdAt: "2026-11-25T10:00:00.000Z",
  title: `Issue ${issueNum}`,
  prompt: "",
  tags: [],
  stages: ["Implement", "Merge"],
  models: {},
  steps: [],
});

const state = vi.hoisted(() => ({
  selected: undefined as number | undefined,
  issues: {} as Record<number, Issue>,
}));

vi.mock("../../ui/factory/store.ts", () => ({
  useStore: <Selected,>(select: (current: typeof state) => Selected) =>
    select(state),
  useCommands: () => ({
    NewIssue: Object.assign(() => {}, { isInFlight: false }),
    OpenIssue: () => {},
  }),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function renderList(): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<IssueList />));
  return container;
}

const listed = (container: HTMLElement) =>
  [...container.querySelectorAll("li")].map(
    (row) => row.textContent?.match(/#\d+/)?.[0],
  );

const tab = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (element) => element.textContent === name,
  )!;

test("issues that have not started are listed under Todo", () => {
  state.issues = { 1: issueOf(1, "new"), 2: issueOf(2, "running") };
  const container = renderList();

  const headings = [...container.querySelectorAll("h2")].map(
    (heading) => heading.textContent,
  );
  expect(headings).toEqual(["In progress", "Todo"]);
  const todo = container.querySelector('section[aria-label="Todo"]');
  expect(todo?.querySelector("li")?.textContent).toContain("#1");
});

test("the Active tab is selected first and lists every issue that is not done", () => {
  state.issues = {
    1: issueOf(1, "new"),
    2: issueOf(2, "running"),
    3: issueOf(3, "waiting-approval"),
    4: issueOf(4, "merged"),
  };
  const container = renderList();

  expect(tab(container, "Active").getAttribute("aria-selected")).toBe("true");
  expect(listed(container)).toEqual(["#3", "#2", "#1"]);
});

test("clicking a tab lists only the issues of that tab", () => {
  state.issues = {
    1: issueOf(1, "new"),
    2: issueOf(2, "merged"),
    3: issueOf(3, "failed"),
    4: issueOf(4, "merged"),
  };
  const container = renderList();

  act(() => tab(container, "Done").click());
  expect(listed(container)).toEqual(["#4", "#2"]);

  act(() => tab(container, "Active").click());
  expect(listed(container)).toEqual(["#3", "#1"]);
});
