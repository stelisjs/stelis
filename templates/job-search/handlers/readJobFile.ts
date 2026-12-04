import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { defineHandler } from "stelisjs";
import { ReadJobFile } from "../commands/commands.ts";
import { jobPathOf, readJob } from "./utils.ts";

const MEDIA_TYPES: Record<string, string> = {
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".typ": "text/plain",
  ".txt": "text/plain",
  ".json": "application/json",
  ".html": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

const mediaTypeOf = (path: string) =>
  MEDIA_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";

async function readInside(directory: string, path: string) {
  const full = resolve(directory, path);
  const inside = relative(directory, full);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    return undefined;
  }
  const found = await stat(full).catch(() => undefined);
  if (!found?.isFile()) {
    return undefined;
  }
  return {
    path: inside.split(sep).join("/"),
    mediaType: mediaTypeOf(full),
    modifiedAt: found.mtime.toISOString(),
    content: (await readFile(full)).toString("base64"),
  };
}

export default defineHandler({
  trigger: ReadJobFile,
  handler: async ({ payload: { jobNum, path } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    const workspace = job?.workspace;
    const file = workspace && (await readInside(jobPathOf(workspace), path));
    if (file === undefined) {
      throw new Error(`${path} is not a file of job #${jobNum}.`);
    }
    return file;
  },
});
