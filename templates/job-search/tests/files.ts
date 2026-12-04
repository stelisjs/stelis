import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { state } from "stelisjs/testing";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export function writeJobFile(jobNum: number, path: string, content: string) {
  const { worktree, directory } =
    state(jobSearchProjection).jobs[jobNum]!.workspace;
  const file = join(worktree, "jobs", directory, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
