import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { RunSearches } from "../../commands/commands.ts";
import { saved } from "../given.ts";
import { assistant, bySkill, eventually, searchRun } from "../sessions.ts";

export const steps = assistant(
  bySkill({
    "find-ads": (session) => session.finish("Added no ads."),
    deduplicate: (session) => session.finish("There was nothing to check."),
  }),
);

export default {
  description:
    "ends the run of the searches as succeeded once the deduplication is done",
  given: [saved(1)],
  when: [RunSearches.create({})],
} satisfies Scenario;

export async function expectAnswers() {
  await eventually(() =>
    expect(searchRun()).toMatchObject({
      status: "succeeded",
      done: ["find-ads", "deduplicate"],
    }),
  );
}
