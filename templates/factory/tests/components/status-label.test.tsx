import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import type { IssueStatus, StageName } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { StatusLabel } from "../../ui/factory/StatusLabel.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const startedAt = "2026-11-25T10:00:00.000Z";

const step = (stage: StageName, status: Step["status"]): Step => ({
  stepId: stage,
  stage,
  status,
  startedAt,
  lines: [],
});

const issueOf = (status: IssueStatus, steps: Step[] = []): Issue => ({
  issueNum: 1,
  status,
  createdAt: startedAt,
  title: "Add a log",
  prompt: "Log it.",
  tags: [],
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

function render(issue: Issue): HTMLElement {
  unmount();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<StatusLabel issue={issue} />));
  return container;
}

const dotOf = (issue: Issue) =>
  render(issue).querySelector<HTMLElement>('[aria-hidden="true"]');

const cases: [IssueStatus, Step[], string][] = [
  ["new", [], "todo"],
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
  "a %s issue shows its status in words next to a dot",
  (status, steps, text) => {
    const issue = issueOf(status, steps);
    expect(render(issue).textContent).toBe(text);
    expect(dotOf(issue)).not.toBeNull();
  },
);

test("a merged issue shows its status without a dot", () => {
  const issue = issueOf("merged", [step("Merge", "done")]);
  expect(render(issue).textContent).toBe("merged");
  expect(dotOf(issue)).toBeNull();
});

test("each status has its own dot color and only a running dot pulses", () => {
  const classes = cases.map(([status, steps]) => ({
    status,
    className: dotOf(issueOf(status, steps))!.className,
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
