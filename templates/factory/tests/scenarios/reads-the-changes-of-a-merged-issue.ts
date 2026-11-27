import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { dispatch, type Scenario, type TestStep } from "stelisjs/testing";
import { Merge, ReadDiff } from "../../commands/commands.ts";
import { factory } from "../../factory.config.ts";
import { addWorktree, git } from "../../git/git.ts";
import { started } from "../given.ts";

const issueNum = 1;
const worktree = join(factory.worktreeRoot, `${issueNum}-add-a-log`);

await addWorktree(
  factory.target,
  worktree,
  `factory/${issueNum}-add-a-log`,
  factory.mainBranch,
);
writeFileSync(join(worktree, "README.md"), "# app\n\nA log.\n");
await git(worktree, ["commit", "--quiet", "-am", "Add a log"]);

export const steps = ({ command, cwd }: TestStep) => ({
  exitCode: 0,
  output: execSync(command, { cwd, encoding: "utf8", stdio: "pipe" }),
});

export default {
  description:
    "reads what a merged issue changed, though the main branch now holds it",
  given: started(issueNum, "implement-simplify", worktree),
  when: [Merge.create({ issueNum })],
} satisfies Scenario;

export async function expectAnswers() {
  expect(await dispatch(ReadDiff, { issueNum })).toEqual({
    files: [{ path: "README.md", patch: "@@ -1 +1,3 @@\n # app\n+\n+A log." }],
  });
}
