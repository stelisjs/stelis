import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Issue } from "../../projections/issues.ts";
import { IssueCard } from "../../ui/factory/IssueCard.tsx";
import { IssueList } from "../../ui/factory/IssueList.tsx";
import { tagColor } from "../../ui/factory/view.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const issueOf = (issueNum: number, tags: string[]): Issue => ({
  issueNum,
  status: "new",
  createdAt: "2026-11-25T10:00:00.000Z",
  title: `Issue ${issueNum}`,
  prompt: "",
  tags,
  stages: [],
  models: {},
  steps: [],
});

const state = vi.hoisted(() => ({
  selected: undefined as number | undefined,
  issues: {} as Record<number, Issue>,
}));

const TagIssue = vi.hoisted(() => vi.fn());

vi.mock("../../ui/factory/store.ts", () => ({
  useStore: <Selected,>(select: (current: typeof state) => Selected) =>
    select(state),
  useCommands: () => ({
    NewIssue: Object.assign(() => {}, { isInFlight: false }),
    OpenIssue: () => {},
    TagIssue,
  }),
}));

let root: Root | undefined;

beforeEach(() => {
  TagIssue.mockClear();
  state.issues = {
    1: issueOf(1, ["chat", "server error"]),
    2: issueOf(2, ["github"]),
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function render(element: ReactNode): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(element));
  return container;
}

const pillsIn = (container: Element) =>
  [...container.querySelectorAll<HTMLElement>("[data-tag]")].map((pill) => ({
    tag: pill.dataset.tag,
    className: pill.className,
  }));

test("the issue list and the issue card show the same tag in the same colour", () => {
  const list = pillsIn(render(<IssueList />));
  expect(list.map(({ tag }) => tag)).toEqual([
    "github",
    "chat",
    "server error",
  ]);
  act(() => root?.unmount());

  const card = pillsIn(render(<IssueCard issue={state.issues[1]!} />));
  expect(card.map(({ tag }) => tag)).toEqual(["chat", "server error"]);
  for (const { tag, className } of [...list, ...card]) {
    expect(className).toContain(tagColor(tag!));
  }
  expect(tagColor("chat")).not.toBe(tagColor("server error"));
});

test("the issue card adds a tag in lowercase and suggests the tags in use", () => {
  const container = render(<IssueCard issue={state.issues[1]!} />);
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Add tag"]',
  )!;
  const suggested = [
    ...container.querySelectorAll<HTMLOptionElement>(
      `datalist[id="${input.getAttribute("list")}"] option`,
    ),
  ].map((option) => option.getAttribute("value"));
  expect(suggested).toEqual(["github"]);

  input.value = " GitHub ";
  act(() => {
    input
      .closest("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(TagIssue).toHaveBeenCalledWith({
    issueNum: 1,
    tags: ["chat", "server error", "github"],
  });
  expect(input.value).toBe("");
});

test("the issue card removes a tag", () => {
  const container = render(<IssueCard issue={state.issues[1]!} />);
  act(() => {
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Remove tag chat"]')!
      .click();
  });

  expect(TagIssue).toHaveBeenCalledWith({
    issueNum: 1,
    tags: ["server error"],
  });
});
