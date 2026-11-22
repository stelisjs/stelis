import { describe, expect, test } from "vite-plus/test";
import { formatRows, recordSummary } from "../run-format.js";

describe("recordSummary", () => {
  test("shows the short scalars a reader tells two runs apart by", () => {
    expect(recordSummary({ repo: "web", attempt: 2, force: false })).toBe(
      `{ repo: "web", attempt: 2, force: false }`,
    );
  });

  test("collapses and cuts a value too long for a line", () => {
    const summary = recordSummary({
      prompt: `Rebase the branch onto main\nand\tresolve conflicts.`,
    });

    expect(summary).toBe(
      `{ prompt: "Rebase the branch onto main and resolve …" }`,
    );
  });

  test("leaves out what a line cannot carry", () => {
    expect(recordSummary({})).toBe("{}");
    expect(
      recordSummary({ files: ["a.ts"], nested: { deeper: { still: "x" } } }),
    ).toBe("{}");
  });
});

describe("formatRows", () => {
  test("aligns every column but the last", () => {
    expect(
      formatRows([
        ["RUN", "TYPE", "INPUT"],
        ["t-1", "rebase", "{}"],
      ]),
    ).toEqual(["RUN  TYPE    INPUT", "t-1  rebase  {}"]);
  });
});
