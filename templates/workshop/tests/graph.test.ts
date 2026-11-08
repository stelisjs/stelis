import { describe, expect, it } from "vitest";
import type { Issue } from "../events/projection.ts";
import { foldKey, graphRows, groupedRows, laneCount, layout, LIST } from "../ui/workshop/graph.ts";

const issue = (issueNum: number, extra: Partial<Issue>): Issue => ({
  issueNum,
  createdAt: `2026-11-06T00:00:0${issueNum}Z`,
  status: "new",
  title: `#${issueNum}`,
  prompt: "",
  stages: [],
  sessions: {},
  ...extra,
});

const commit = (sha: string, subject: string) => ({ sha, subject, at: "2026-11-06T00:00:00Z" });

describe("the graph", () => {
  it("shows a merged issue in place of its commit on the trunk", () => {
    const merged = issue(1, {
      status: "merged",
      base: "aaa",
      merge: { into: "main", running: false, head: "bbb", sha: "bbb" },
    });
    const rows = graphRows({ 1: merged }, [
      commit("bbb", "feat: add a page"),
      commit("aaa", "Start"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["bbb", "aaa"]);
    expect(rows[0]).toMatchObject({ kind: "commit", issue: merged });
    expect(rows[1]).toMatchObject({ kind: "commit", issue: undefined });
    expect(laneCount(rows)).toBe(1);
  });

  it("keeps an unmerged issue in its own lane above its base", () => {
    const open = issue(2, { status: "open", base: "aaa" });
    const rows = graphRows({ 2: open }, [commit("aaa", "Start")]);

    expect(rows.map((row) => row.key)).toEqual(["#2", "aaa"]);
    expect(rows[0]).toMatchObject({ kind: "issue", lane: 1, base: 0 });
  });

  it("reuses lanes so merged issues never push open rails outward", () => {
    const merged = (n: number) =>
      issue(n, {
        status: "merged",
        base: `base-${n}`,
        merge: { into: "main", running: false, head: `merge-${n}`, sha: `merge-${n}` },
      });
    const planned = issue(7, {});
    const top = issue(8, { status: "open", base: "merge-3" });
    const lower = issue(9, { status: "open", base: "merge-1" });
    const issues = Object.fromEntries(
      [merged(1), merged(2), merged(3), planned, top, lower].map((t) => [t.issueNum, t]),
    );
    const rows = graphRows(issues, [
      commit("merge-3", "Merge 3"),
      commit("merge-2", "Merge 2"),
      commit("merge-1", "Merge 1"),
    ]);

    expect(rows.map((row) => row.key)).toEqual(["#7", "#8", "merge-3", "merge-2", "#9", "merge-1"]);
    expect(rows[0]).toMatchObject({ lane: 1, base: 0 });
    expect(rows[1]).toMatchObject({ lane: 1, base: 1 });
    expect(rows[4]).toMatchObject({ lane: 1, base: 4 });
    expect(laneCount(rows)).toBe(2);
  });

  it("joins every root issue to the trunk at its own row", () => {
    const first = issue(1, {});
    const second = issue(2, {});
    const open = issue(3, { status: "open", base: "aaa" });
    const rows = graphRows({ 1: first, 2: second, 3: open }, [commit("aaa", "Start")]);

    expect(rows.map((row) => row.key)).toEqual(["#2", "#1", "#3", "aaa"]);
    expect(rows[0]).toMatchObject({ lane: 1, planned: true, base: 0 });
    expect(rows[1]).toMatchObject({ lane: 1, planned: true, base: 1 });
    expect(rows[2]).toMatchObject({ lane: 1, planned: false, base: 2 });
    expect(laneCount(rows)).toBe(2);
  });

  it("lists the first of a run of more than three plain commits and folds the rest below it", () => {
    const rows = graphRows({}, [
      commit("ddd", "Fourth"),
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows).toEqual([
      { kind: "commit", key: "ddd", commit: commit("ddd", "Fourth"), issue: undefined },
      {
        kind: "commits",
        key: "ccc",
        commits: [commit("ccc", "Third"), commit("bbb", "Second"), commit("aaa", "First")],
      },
    ]);
  });

  it("lists every commit of a run of up to three plain commits", () => {
    const commits = [commit("ccc", "Third"), commit("bbb", "Second"), commit("aaa", "First")];
    const rows = graphRows({}, commits);

    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commit", "ccc"],
      ["commit", "bbb"],
      ["commit", "aaa"],
    ]);
    expect(rows.map((row) => foldKey(rows, row))).toEqual([undefined, undefined, undefined]);
  });

  it("lists a lone plain commit without a fold below it", () => {
    const rows = graphRows({}, [commit("aaa", "First")]);

    expect(rows.map((row) => row.kind)).toEqual(["commit"]);
  });

  it("joins an issue's rail to the trunk at its own row", () => {
    const open = issue(2, { status: "open", base: "bbb" });
    const rows = graphRows({ 2: open }, [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commit", "ccc"],
      ["issue", "#2"],
      ["commit", "bbb"],
      ["commit", "aaa"],
    ]);
    expect(rows[1]).toMatchObject({ kind: "issue", lane: 1, base: 1 });
  });

  it("lists every commit of a run whose fold is expanded", () => {
    const commits = [
      commit("ddd", "Fourth"),
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ];
    const folded = graphRows({}, commits);
    const key = foldKey(folded, folded[1]!);
    const rows = graphRows({}, commits, { expanded: new Set([key!]) });

    expect(key).toBe("ccc");
    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ["commit", "ddd"],
      ["commit", "ccc"],
      ["commit", "bbb"],
      ["commit", "aaa"],
    ]);
    expect(rows.map((row) => foldKey(rows, row))).toEqual(["ccc", "ccc", "ccc", "ccc"]);
  });

  it("folds a run again when its first commit is clicked", () => {
    const commits = [
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
      commit("000", "Zeroth"),
    ];
    const rows = graphRows({}, commits);

    expect(foldKey(rows, rows[0]!)).toBe("bbb");
  });

  it("has nothing to fold for a landed commit or a lone commit", () => {
    const landed = issue(1, {
      status: "merged",
      base: "aaa",
      merge: { into: "main", running: false, head: "bbb", sha: "bbb" },
    });
    const rows = graphRows({ 1: landed }, [commit("bbb", "feat: landed"), commit("aaa", "Start")]);

    expect(rows.map((row) => foldKey(rows, row))).toEqual([undefined, undefined]);
  });

  it("gives a folded row less height than an issue", () => {
    const open = issue(2, { status: "open", base: "ddd" });
    const rows = graphRows({ 2: open }, [
      commit("ddd", "Fourth"),
      commit("ccc", "Third"),
      commit("bbb", "Second"),
      commit("aaa", "First"),
    ]);

    expect(rows.map((row) => row.kind)).toEqual(["issue", "commit", "commits"]);
    expect(layout(LIST, rows)).toEqual({
      centers: [LIST.row / 2, LIST.row * 1.5, LIST.row * 2 + LIST.tick / 2],
      height: LIST.row * 2 + LIST.tick,
    });
  });

  it("lists only issues when commits are hidden", () => {
    const merged = issue(1, {
      status: "merged",
      base: "aaa",
      merge: { into: "main", running: false, head: "ccc", sha: "ccc" },
    });
    const open = issue(2, { status: "open", base: "bbb" });
    const rows = graphRows(
      { 1: merged, 2: open },
      [commit("ccc", "feat: landed"), commit("bbb", "Second"), commit("aaa", "First")],
      { commits: false },
    );

    expect(rows.map((row) => row.key)).toEqual(["ccc", "#2"]);
    expect(rows[1]).toMatchObject({ kind: "issue", lane: 1, base: 1 });
  });

  it("groups issues into todo, in progress and done, with the trunk under done", () => {
    const planned = issue(1, {});
    const open = issue(2, { status: "open", base: "bbb" });
    const merged = issue(3, {
      status: "merged",
      base: "aaa",
      merge: { into: "main", running: false, head: "bbb", sha: "bbb" },
    });
    const groups = groupedRows({ 1: planned, 2: open, 3: merged }, [
      commit("bbb", "feat: landed"),
      commit("aaa", "First"),
    ]);

    expect(groups.map(({ group, rows }) => [group, rows.map((row) => row.key)])).toEqual([
      ["todo", ["#1"]],
      ["progress", ["#2"]],
      ["done", ["bbb", "aaa"]],
    ]);
    expect(groups[1]!.rows[0]).toMatchObject({ lane: 1, base: 0 });
  });
});
