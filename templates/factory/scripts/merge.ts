import { spawnSync } from "node:child_process";

const [branch, worktree] = process.argv.slice(2);
if (!branch || !worktree) {
  console.error("Usage: node scripts/merge.ts <branch> <worktree>");
  process.exit(2);
}

function run(...args: string[]): number {
  console.log(`$ git ${args.join(" ")}`);
  return spawnSync("git", args, { stdio: "inherit" }).status ?? 1;
}

const succeeds = (...args: string[]) => spawnSync("git", args).status === 0;

const trunk = spawnSync("git", ["symbolic-ref", "--short", "HEAD"], {
  encoding: "utf8",
});
const into = trunk.stdout.trim();
if (trunk.status !== 0 || !into) {
  console.error("The checkout to merge into has no branch checked out.");
  process.exit(1);
}

const rebased = run("-C", worktree, "rebase", into);
if (rebased !== 0) {
  if (succeeds("-C", worktree, "rebase", "--show-current-patch")) {
    run("-C", worktree, "rebase", "--abort");
  }
  process.exit(rebased);
}

process.exit(run("merge", "--ff-only", branch));
