import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, vi } from "vitest";
import { setupApp } from "stelisjs/testing";
import config from "../config.ts";
import type { Workshop } from "../workshop.ts";

Object.assign(process.env, {
  GIT_AUTHOR_NAME: "Workshop",
  GIT_AUTHOR_EMAIL: "workshop@example.com",
  GIT_COMMITTER_NAME: "Workshop",
  GIT_COMMITTER_EMAIL: "workshop@example.com",
});

function targetRepository(): string {
  const target = join(mkdtempSync(join(realpathSync(tmpdir()), "workshop-")), "app");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "README.md"), "# app\n");
  const git = (...args: string[]) => execFileSync("git", ["-C", target, ...args]);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "Start");
  return target;
}

vi.mock("../project.config.ts", () => {
  const target = targetRepository();
  const root = resolve(fileURLToPath(import.meta.url), "../..");
  const merge = {
    kind: "merge",
    command: `node ${join(root, "scripts/merge.ts")} {{branch}}`,
    prompt: "rebasePrompt",
  } as const;
  const workshop: Workshop = {
    root,
    target,
    mainBranch: "main",
    worktreeRoot: `${target}.worktrees`,
    port: 4234,
    uiPort: 4236,
    url: "http://localhost:4234",
    db: "postgres://stelis:stelis@localhost:5433/workshop",
    workflows: [
      {
        name: "Implement",
        stages: [
          { kind: "implement", prompt: "implementPrompt" },
          { kind: "commit", prompt: "commitPrompt" },
          merge,
        ],
      },
      {
        name: "Implement, review",
        stages: [
          { kind: "implement", model: "opus", prompt: "implementPrompt" },
          { kind: "review", model: "opus", prompt: "reviewPrompt" },
          { kind: "commit", prompt: "commitPrompt" },
          merge,
        ],
      },
      {
        name: "Plan, approve, implement, review",
        stages: [
          { kind: "plan", model: "fable", prompt: "planPrompt" },
          { kind: "approval" },
          { kind: "implement", model: "opus", prompt: "implementPlanPrompt" },
          { kind: "review", model: "fable", prompt: "reviewPlanPrompt" },
          { kind: "commit", prompt: "commitPrompt" },
          merge,
        ],
      },
    ],
  };
  return { workshop };
});

setupApp(config, { beforeEach, afterEach });
