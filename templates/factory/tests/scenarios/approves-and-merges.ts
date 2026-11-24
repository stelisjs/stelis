import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Commit, Merge } from "../../commands/commands.ts";
import { issues, type Issue, type Step } from "../../projections/issues.ts";
import type { State } from "../../ui/factory/state.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing();

const merged = {
  status: "merged",
  steps: [
    { stage: "Commit", status: "done", sha: expect.any(String) },
    { stage: "Merge", status: "done", sha: expect.any(String) },
  ],
} satisfies Partial<Omit<Issue, "steps">> & { steps: Partial<Step>[] };

export default {
  description: "merges a committed issue once Merge is sent",
  given: started(issueNum),
  when: [Commit.create({ issueNum }), Merge.create({ issueNum })],
  expectProjection: [issues, { issues: { [issueNum]: merged } }],
  expectUiState: { issues: { [issueNum]: merged } },
} satisfies Scenario<State>;
