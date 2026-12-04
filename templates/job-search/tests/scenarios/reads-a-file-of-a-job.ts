import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobWorktree, ReadJobFile } from "../../commands/commands.ts";
import { writeJobFile } from "../files.ts";
import { ad } from "../given.ts";

export default {
  description: "reads a file of a job with its media type, in base64",
  given: [ad(1)],
  when: [AddJobWorktree.create({ jobNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  writeJobFile(1, "research/company.md", "## Acme ✓\n");
  const file = await dispatch(ReadJobFile, {
    jobNum: 1,
    path: "research/company.md",
  });
  expect(file).toEqual({
    path: "research/company.md",
    mediaType: "text/markdown",
    modifiedAt: expect.any(String),
    content: Buffer.from("## Acme ✓\n").toString("base64"),
  });
}
