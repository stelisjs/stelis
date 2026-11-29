import { expect } from "vitest";
import type { Scenario } from "stelisjs/testing";
import { Setup } from "../../commands/commands.ts";
import { issues } from "../../projections/issues.ts";
import { started } from "../given.ts";
import { linting } from "../steps.ts";

const issueNum = 1;

const error = [
  "  x eslint(curly): Expected { after 'if' condition.",
  "   ,-[handlers/stages/lint.ts:12:5]",
  "12 |     if (failed) return;",
  "   `----",
].join("\n");

const warnings = Array.from({ length: 254 }, (_, line) =>
  [
    "  ! react(only-export-components): Fast refresh only works when a file only exports components.",
    `   ,-[ui/factory/App.tsx:${line + 1}:14]`,
    `${line + 1} | export const store = createStore();`,
    "   `----",
  ].join("\n"),
);

export const steps = linting({ errors: [error], warnings });

export default {
  description:
    "fails a lint run with one error and many warnings, with the error and no warning in its output",
  given: started(issueNum),
  when: [Setup.create({ issueNum })],
  expectProjection: [
    issues,
    {
      issues: {
        [issueNum]: {
          steps: [
            { stage: "Setup", status: "done" },
            { stage: "Implement", status: "done" },
            { stage: "Simplify", status: "done" },
            { stage: "Format", status: "done" },
            {
              stage: "Lint",
              status: "failed",
              output: `${error.trimStart()}\n\nFound 254 warnings and 1 error.`,
              runId: expect.any(String),
            },
          ],
        },
      },
    },
  ],
} satisfies Scenario;
