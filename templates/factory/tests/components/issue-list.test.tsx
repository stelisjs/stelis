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

test("issues that have not started are listed under Todo", () => {
  state.issues = { 1: issueOf(1, "new"), 2: issueOf(2, "running") };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<IssueList onNewIssue={() => {}} />));

  const headings = [...container.querySelectorAll("h2")].map(
    (heading) => heading.textContent,
  );
  expect(headings).toEqual(["In progress", "Todo"]);
  const todo = container.querySelector('section[aria-label="Todo"]');
  expect(todo?.querySelector("li")?.textContent).toContain("#1");
});
