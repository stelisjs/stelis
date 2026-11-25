import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { IssueStatus, StageName } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { StatusDot } from "../../ui/factory/StatusDot.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const startedAt = "2026-11-25T10:00:00.000Z";

const step = (stage: StageName, status: Step["status"]): Step => ({
  stepId: stage,
  stage,
  status,
  startedAt,
});

const issueOf = (status: IssueStatus, steps: Step[] = []): Issue => ({
  issueNum: 1,
  status,
  createdAt: startedAt,
  title: "Add a log",
  prompt: "Log it.",
  stages: ["Implement", "Lint", "Merge"],
  models: {},
  steps,
});

let root: Root | undefined;

function unmount() {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
}

afterEach(unmount);

function render(issue: Issue): HTMLElement | null {
  unmount();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<StatusDot issue={issue} />));
  return container.querySelector<HTMLElement>('[role="img"]');
}

const dotOf = (issue: Issue): HTMLElement => render(issue)!;

async function hover(dot: HTMLElement): Promise<string | undefined> {
  const trigger = dot.parentElement!;
  await act(async () => {
    trigger.dispatchEvent(
      new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
    );
    trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent("mouseenter"));
    trigger.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  return document.querySelector('[role="tooltip"]')?.textContent ?? undefined;
}

const cases: [IssueStatus, Step[], string][] = [
  ["new", [], "new"],
  ["running", [step("Implement", "running")], "running Implement"],
  [
    "waiting-approval",
    [step("Implement", "done"), step("Lint", "done")],
    "waiting for your approval",
  ],
  ["failed", [step("Lint", "failed")], "Lint failed"],
  ["stopped", [step("Implement", "done")], "Implement is done"],
];

test.each(cases)(
  "hovering the dot of a %s issue shows its status",
  async (status, steps, text) => {
    const dot = dotOf(issueOf(status, steps));
    expect(dot.getAttribute("aria-label")).toBe(text);
    expect(dot.textContent).toBe("");
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(await hover(dot)).toBe(text);
  },
);

test("a merged issue has no dot", () => {
  expect(render(issueOf("merged", [step("Merge", "done")]))).toBeNull();
});

test("each status has its own dot color and only a running dot pulses", () => {
  const classes = cases.map(([status, steps]) => ({
    status,
    className: dotOf(issueOf(status, steps)).className,
  }));
  expect(new Set(classes.map(({ className }) => className)).size).toBe(
    cases.length,
  );
  expect(
    classes
      .filter(({ className }) => /\banimate-(?!none)/.test(className))
      .map(({ status }) => status),
  ).toEqual(["running"]);
});
