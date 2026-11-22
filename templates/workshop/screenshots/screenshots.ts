import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ScenarioScreenshots } from "../events/schema.ts";
import { workshop } from "../project.config.ts";

const SCREENSHOT = /^\d+-(.+)\.png$/;

async function entries(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

export async function screenshotsIn(
  worktree: string,
): Promise<ScenarioScreenshots[]> {
  const scenarios: ScenarioScreenshots[] = [];
  for (const recordings of workshop.recordings) {
    const recorded = (await entries(join(worktree, recordings))).filter(
      (entry) => entry.isDirectory(),
    );
    for (const { name } of recorded.sort(byName)) {
      const directory = join(recordings, name);
      const files = (await entries(join(worktree, directory))).sort(byName);
      const screenshots = files.flatMap((file) => {
        const command = SCREENSHOT.exec(file.name)?.[1];
        return command === undefined
          ? []
          : [{ command, file: join(directory, file.name) }];
      });
      if (screenshots.length > 0) {
        scenarios.push({ directory, name, screenshots });
      }
    }
  }
  return scenarios;
}

export async function screenshotUrl(
  worktree: string,
  file: string,
): Promise<string> {
  const saved = (await screenshotsIn(worktree)).flatMap(
    ({ screenshots }) => screenshots,
  );
  if (!saved.some((screenshot) => screenshot.file === file)) {
    throw new Error(`There is no screenshot ${file}.`);
  }
  const image = await readFile(join(worktree, file));
  return `data:image/png;base64,${image.toString("base64")}`;
}

export async function clearScreenshots(worktree: string): Promise<void> {
  for (const recordings of workshop.recordings) {
    await rm(join(worktree, recordings), { recursive: true, force: true });
  }
}
