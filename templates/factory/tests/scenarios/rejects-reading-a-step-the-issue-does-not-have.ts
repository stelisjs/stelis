import { expectRejected, type Scenario } from "stelisjs/testing";
import { ReadStepOutput, Setup } from "../../commands/commands.ts";
import { started } from "../given.ts";
import { lintOutput, passing } from "../steps.ts";

const issueNum = 1;

export const steps = passing([/^pnpm lint$/, lintOutput]);

export default {
  description: "rejects reading the output of a step the issue does not have",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
} satisfies Scenario;

export async function expectAnswers() {
  await expectRejected(
    ReadStepOutput,
    { issueNum, step: "nope" },
    'Issue #1 has no step "nope": take the `id` of a step from `GetIssue`.',
  );
}
