import { describe, expect, it } from "vitest";
import { readPrompt } from "../prompts.ts";

describe("a prompt", () => {
  it("fills its variables once, leaving braces inside the values as they are", () => {
    const filled = readPrompt("rebasePrompt", {
      issueNum: "1",
      mainBranch: "main",
      output: "CONFLICT in {{mainBranch}}",
    });
    expect(filled).toContain("onto main before merging it failed");
    expect(filled).toContain("CONFLICT in {{mainBranch}}");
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
