import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Factory } from "../factory.config.ts";

Object.assign(process.env, {
  GIT_AUTHOR_NAME: "Factory",
  GIT_AUTHOR_EMAIL: "factory@example.com",
  GIT_COMMITTER_NAME: "Factory",
  GIT_COMMITTER_EMAIL: "factory@example.com",
});

function targetRepository(): string {
  const target = join(
    mkdtempSync(join(realpathSync(tmpdir()), "factory-")),
    "app",
  );
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "README.md"), "# app\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", target, ...args]);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "Start");
  return target;
}

export function testProject(): Omit<Factory, "scenarios"> {
  const target = targetRepository();
  return {
    target,
    mainBranch: "main",
    worktreeRoot: `${target}.factory-worktrees`,
  };
}
