import { describe, expect, test } from "vitest";
import { taskPrompt } from "../prompt.js";

const task = (input: Record<string, unknown>) => ({
  taskId: "t-91",
  taskType: "rebase",
  input,
});

describe("taskPrompt", () => {
  test("leads with the task's own instructions, then the rest of its input", () => {
    const prompt = taskPrompt(
      task({
        prompt: "Rebase web onto main.",
        context: "Two commits touch the lockfile.",
        repo: "web",
        branch: "feature-x",
      }),
    );

    expect(prompt).toContain("Rebase web onto main.\n\nTwo commits touch the lockfile.");
    expect(prompt).toContain(`"repo": "web"`);
    expect(prompt).toContain(`"branch": "feature-x"`);
    // The instructions are the prose above, not repeated as data.
    expect(prompt).not.toContain(`"prompt"`);
  });

  test("says how to ask, how to resume a timed-out ask, and how to finish", () => {
    const prompt = taskPrompt(task({ prompt: "Tidy the changelog." }));

    expect(prompt).toContain("t-91");
    expect(prompt).toContain("orchid ask --task t-91");
    expect(prompt).toContain("one --q per question");
    expect(prompt).toContain("orchid wait <ask-id>");
    expect(prompt).toContain("orchid success --task t-91");
    expect(prompt).toContain("orchid fail --task t-91");
  });

  test("carries a task that names no instructions on its input alone", () => {
    const prompt = taskPrompt(task({ repo: "web" }));

    expect(prompt).toContain(`"repo": "web"`);
    expect(prompt).toContain("orchid success --task t-91");
  });
});
