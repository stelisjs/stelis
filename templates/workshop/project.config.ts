import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inLinkedWorktree, repositoryRoot } from "./git/git.ts";
import type { Workshop } from "./workshop.ts";

const root = dirname(fileURLToPath(import.meta.url));
const target = repositoryRoot(resolve(root, "../.."));

const previewing = inLinkedWorktree(root);
const port = previewing ? 4334 : 4234;
const uiPort = previewing ? 4336 : 4236;
const db = `postgres://stelis:stelis@localhost:5433/${previewing ? "preview" : "workshop"}`;

export const workshop: Workshop = {
  root,
  target,
  mainBranch: "main",
  worktreeRoot: `${target}.worktrees`,
  port,
  uiPort,
  url: `http://localhost:${port}`,
  db,
  previewDatabase: "postgres://stelis:stelis@localhost:5433/preview",
  preview:
    "pnpm install && pnpm build && cd templates/workshop && node ../../stelis/dist/cli/index.js start",
  setup: "pnpm install && pnpm build",
  format: "pnpm format",
  lint: "pnpm lint",
  test: "pnpm test",
};
