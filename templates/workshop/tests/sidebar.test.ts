import { describe, expect, it } from "vitest";
import type { Issue } from "../projections/issuesProjection.ts";
import { grouped, layout, listed, ROW } from "../ui/workshop/sidebar.ts";

const issue = (issueNum: number, extra: Partial<Issue> = {}): Issue => ({
  issueNum,
  createdAt: `2026-11-06T00:00:0${issueNum}Z`,
  status: "new",
  title: `#${issueNum}`,
  prompt: "",
  updates: [],
  steps: [],
  turns: [],
  ...extra,
});

const merged = (issueNum: number) =>
  issue(issueNum, {
    status: "merged",
    base: "aaa",
    merge: { into: "main", running: false, head: "bbb", sha: "bbb" },
  });

describe("the sidebar", () => {
  it("lists issues newest first", () => {
    const rows = listed({ 1: issue(1), 2: issue(2, { status: "open" }), 3: merged(3) });

    expect(rows.map((row) => row.issueNum)).toEqual([3, 2, 1]);
  });

  it("groups issues into todo, in progress and done", () => {
    const groups = grouped({ 1: issue(1), 2: issue(2, { status: "open" }), 3: merged(3) });

    expect(groups.map(({ group, issues }) => [group, issues.map((row) => row.issueNum)])).toEqual([
      ["todo", [1]],
      ["progress", [2]],
      ["done", [3]],
    ]);
  });

  it("gives a merged issue less height than an open one", () => {
    const rows = [issue(2, { status: "open" }), merged(1)];

    expect(layout(rows)).toEqual({
      centers: [ROW.card / 2, ROW.card + ROW.line / 2],
      height: ROW.card + ROW.line,
    });
  });
});
