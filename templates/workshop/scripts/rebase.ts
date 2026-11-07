import { spawnSync } from "node:child_process";
import { git, rebaseTarget } from "../git/git.ts";

const [onto] = process.argv.slice(2);
if (!onto) {
  console.error("Usage: node scripts/rebase.ts <branch>");
  process.exit(2);
}

function run(...args: string[]): void {
  console.log(`$ git ${args.join(" ")}`);
  const { status } = spawnSync("git", args, { stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
}

const cwd = process.cwd();
if ((await git(cwd, ["remote"])).trim()) run("fetch", "--all", "--prune");
run("rebase", await rebaseTarget(cwd, onto));
