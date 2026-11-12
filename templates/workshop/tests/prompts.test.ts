import { describe, expect, it } from "vitest";
import { readPrompt } from "../prompts.ts";

describe("a prompt", () => {
  it("fills its variables once, leaving braces inside the values as they are", () => {
    const filled = readPrompt("rebasePrompt", {
      issue: "Keep {{mainBranch}}",
      mainBranch: "main",
      output: "CONFLICT",
    });
    expect(filled).toContain("into main failed");
    expect(filled).toMatch(/Issue:\nKeep \{\{mainBranch\}\}$/);
  });

  it("names a variable it is not given", () => {
    expect(() => readPrompt("commitPrompt", { issue: "Fix" })).toThrow(
      "uses {{mainBranch}}, which is not set here.",
    );
  });

  it("names a prompt file that does not exist", () => {
    expect(() => readPrompt("missingPrompt", {})).toThrow(
      /There is no prompt .*missingPrompt\.md\./,
    );
  });
});
