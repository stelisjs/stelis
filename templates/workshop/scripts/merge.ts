import { spawnSync } from "node:child_process";

const [branch] = process.argv.slice(2);
if (!branch) {
  console.error("Usage: node scripts/merge.ts <branch>");
  process.exit(2);
}

function run(...args: string[]): number {
  console.log(`$ git ${args.join(" ")}`);
  return spawnSync("git", args, { stdio: "inherit" }).status ?? 1;
}

const status = run("merge", "--no-edit", branch);
if (status !== 0) {
  if (spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status === 0) {
    run("merge", "--abort");
  }
  process.exit(status);
}
