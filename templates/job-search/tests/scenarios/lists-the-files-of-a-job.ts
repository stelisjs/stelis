import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobWorktree, ListJobFiles } from "../../commands/commands.ts";
import { writeJobFile } from "../files.ts";
import { ad } from "../given.ts";

export default {
  description:
    "lists the files under the job's directory by their path in it, and none for a job without a worktree",
  given: [ad(1), ad(2)],
  when: [AddJobWorktree.create({ jobNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  writeJobFile(1, "research/glassdoor-reviews.md", "## Rating\n");
  writeJobFile(1, "cv/cv.typ", "= Ana\n");
  writeJobFile(1, "research/company.md", "## Acme\n");
  const { files } = await dispatch(ListJobFiles, { jobNum: 1 });
  expect(files).toEqual([
    { path: "cv/cv.typ", size: 6, modifiedAt: expect.any(String) },
    { path: "research/company.md", size: 8, modifiedAt: expect.any(String) },
    {
      path: "research/glassdoor-reviews.md",
      size: 10,
      modifiedAt: expect.any(String),
    },
  ]);
  expect(await dispatch(ListJobFiles, { jobNum: 2 })).toEqual({ files: [] });
}
