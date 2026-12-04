import { expectRejected, type Scenario } from "stelisjs/testing";
import { AddJobWorktree, ReadJobFile } from "../../commands/commands.ts";
import { ad } from "../given.ts";

export default {
  description:
    "refuses to read a path that leaves the job's directory or names no file",
  given: [ad(1)],
  when: [AddJobWorktree.create({ jobNum: 1 })],
} satisfies Scenario;

export async function expectAnswers() {
  await expectRejected(
    ReadJobFile,
    { jobNum: 1, path: "../../cv.typ" },
    "../../cv.typ is not a file of job #1.",
  );
  await expectRejected(
    ReadJobFile,
    { jobNum: 1, path: "research/company.md" },
    "research/company.md is not a file of job #1.",
  );
}
