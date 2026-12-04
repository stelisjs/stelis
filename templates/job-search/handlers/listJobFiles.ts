import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { defineHandler } from "stelisjs";
import { ListJobFiles } from "../commands/commands.ts";
import type { JobFile } from "../events/schema.ts";
import { jobPathOf, readJob } from "./utils.ts";

async function listFiles(directory: string): Promise<JobFile[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const full = join(entry.parentPath, entry.name);
        const { size, mtime } = await stat(full);
        return {
          path: relative(directory, full).split(sep).join("/"),
          size,
          modifiedAt: mtime.toISOString(),
        };
      }),
  );
  return files.sort((one, other) => one.path.localeCompare(other.path));
}

export default defineHandler({
  trigger: ListJobFiles,
  handler: async ({ payload: { jobNum } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    const workspace = job?.workspace;
    return {
      files:
        workspace === undefined ? [] : await listFiles(jobPathOf(workspace)),
    };
  },
});
