import { readdir, readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { JobFile } from "../events/schema.ts";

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

export const mediaTypeOf = (path: string) =>
  MEDIA_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";

export async function listFiles(directory: string): Promise<JobFile[]> {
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

export async function readInside(directory: string, path: string) {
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
