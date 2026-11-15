import { describe, expect, it } from "vitest";
import { readPrompt } from "../prompts.ts";

describe("a prompt", () => {
  it("fills its variables once, leaving braces inside the values as they are", () => {
    const filled = readPrompt("failurePrompt", {
      step: "lint",
      log: "lint.log",
      output: "error in {{step}}",
    });
    expect(filled).toContain("The lint step failed");
    expect(filled).toContain("error in {{step}}");
  });

  it("names a variable it is not given", () => {
    expect(() => readPrompt("commitPrompt", { issueNum: "1" })).toThrow(
      "uses {{mainBranch}}, which is not set here.",
    );
  });

  it("names a prompt file that does not exist", () => {
    expect(() => readPrompt("missingPrompt", {})).toThrow(
      /There is no prompt .*missingPrompt\.md\./,
    );
  });
});
