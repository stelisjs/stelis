import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

const identity = {
  GIT_AUTHOR_NAME: "Workshop",
  GIT_AUTHOR_EMAIL: "workshop@example.com",
  GIT_COMMITTER_NAME: "Workshop",
  GIT_COMMITTER_EMAIL: "workshop@example.com",
};

function targetRepository(): string {
  const target = join(mkdtempSync(join(tmpdir(), "workshop-")), "app");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "README.md"), "# app\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", target, ...args], { env: { ...process.env, ...identity } });
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "Start");
  return target;
}

export default defineConfig({
  test: {
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    env: { ...identity, WORKSHOP_TARGET: targetRepository() },
  },
});
