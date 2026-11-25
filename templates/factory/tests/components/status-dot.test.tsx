import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { IssueStatus, StageName } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { StatusDot } from "../../ui/factory/StatusDot.tsx";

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
  steps,
});

function render(issue: Issue): HTMLElement | null {
  document.body.innerHTML = renderToStaticMarkup(<StatusDot issue={issue} />);
  return document.querySelector<HTMLElement>('[role="img"]');
}

const dotOf = (issue: Issue): HTMLElement => render(issue)!;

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
  "the dot of a %s issue names its status",
  (status, steps, text) => {
    const dot = dotOf(issueOf(status, steps));
    expect(dot.getAttribute("title")).toBe(text);
    expect(dot.getAttribute("aria-label")).toBe(text);
    expect(dot.textContent).toBe("");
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
