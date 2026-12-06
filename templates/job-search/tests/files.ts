import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, state } from "stelisjs/testing";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export function writeJobFile(jobNum: number, path: string, content: string) {
  const { worktree, directory } =
    state(jobSearchProjection).jobs[jobNum]!.workspace;
  const file = join(worktree, "jobs", directory, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export const CV_ATTACHMENT = "0193a5d2-7c1e-7000-8000-000000000001";

export function attachCv(content: string) {
  app().attachments.files.set(CV_ATTACHMENT, new TextEncoder().encode(content));
}
