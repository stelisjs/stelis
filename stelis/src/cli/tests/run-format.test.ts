import { describe, expect, test } from "vite-plus/test";
import { formatRows, inputSummary } from "../run-format.js";

describe("inputSummary", () => {
  test("shows the short scalars a reader tells two runs apart by", () => {
    expect(inputSummary({ repo: "web", attempt: 2, force: false })).toBe(
      `{ repo: "web", attempt: 2, force: false }`,
    );
  });

  test("collapses and cuts a value too long for a line", () => {
    const summary = inputSummary({
      prompt: `Rebase the branch onto main\nand\tresolve conflicts.`,
    });

    expect(summary).toBe(`{ prompt: "Rebase the branch onto main and resolve …" }`);
  });

  test("leaves out what a line cannot carry", () => {
    expect(inputSummary({})).toBe("{}");
    expect(inputSummary({ files: ["a.ts"], nested: { deeper: { still: "x" } } })).toBe("{}");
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
