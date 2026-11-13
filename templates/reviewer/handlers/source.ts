import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { defineHandler } from "stelisjs";
import { FindDefinitions, ReadReviewFile } from "../commands/commands.ts";
import { reviewProjection, type Review, type State } from "../events/projection.ts";
import {
  runningPart,
  type DefinitionLookup,
  type DefinitionTarget,
  type Tree,
} from "../events/schema.ts";
import { git } from "../scripts/review-git.ts";
import { definitionsAt } from "./language-server.ts";

function inRepo(repo: string, path: string): string | undefined {
  const inside = relative(repo, resolve(repo, path));
  return inside && !inside.startsWith("..") && !isAbsolute(inside) ? inside : undefined;
}

async function readTree(repo: string, tree: Tree, path: string): Promise<string> {
  if (tree === "worktree") {
    return readFile(resolve(repo, path), "utf8");
  }
  return git(repo, ["cat-file", "blob", `${tree === "index" ? "" : tree}:${path}`]);
}

async function readLookedUp(state: State, lookup: DefinitionLookup) {
  const { reviewId, snapshotId, origin } = lookup;
  const review = state.reviews[reviewId];
  if (review?.snapshot?.snapshotId !== snapshotId) {
    throw new Error("That snapshot is not the review's current one. Reload the review.");
  }
  const repo = review.dir;
  const path = inRepo(repo, lookup.path);
  if (!path) {
    throw new Error(`${lookup.path} is not a path inside the repository.`);
  }
  if (origin === "disk") {
    return { repo, path, text: await readTree(repo, "worktree", path) };
  }
  const loaded = review.snapshot.parts.find((candidate) => candidate.part === origin.part);
  if (!loaded) {
    throw new Error(`The snapshot has no ${origin.part} part.`);
  }
  return { repo, path, text: await readTree(repo, loaded.trees[origin.side], path) };
}

export async function readRunningFile(review: Review, path: string): Promise<string> {
  const part = runningPart(review.snapshot?.parts ?? []);
  if (!part) {
    throw new Error("Load the diff before reading the code under review.");
  }
  const inside = inRepo(review.dir, path);
  if (!inside) {
    throw new Error(`${path} is not a path inside the repository.`);
  }
  try {
    return await readTree(review.dir, part.trees.additions, inside);
  } catch {
    throw new Error(`The code under review has no file ${path}.`);
  }
}

export const readReviewFile = defineHandler({
  trigger: ReadReviewFile,
  handler: async ({ payload }, { getState }) => {
    const { reviewId, snapshotId, path } = payload;
    const review = (await getState(reviewProjection)).reviews[reviewId];
    if (review?.snapshot?.snapshotId !== snapshotId) {
      throw new Error("That snapshot is not the review's current one. Reload the review.");
    }
    return { text: await readRunningFile(review, path) };
  },
});

export const findDefinitions = defineHandler({
  trigger: FindDefinitions,
  handler: async ({ payload }, { getState }) => {
    const { repo, path, text } = await readLookedUp(await getState(reviewProjection), payload);
    const found = await definitionsAt(repo, path, text, {
      line: payload.line - 1,
      character: payload.column - 1,
    });
    const files: Record<string, string> = {};
    const targets: DefinitionTarget[] = [];
    for (const { file, range } of found) {
      const inside = inRepo(repo, file);
      const same = inside === path;
      const shown = inside ?? file;
      files[shown] ??= same ? text : await readFile(file, "utf8");
      const { start, end } = range;
      targets.push({
        path: shown,
        inRepo: inside !== undefined,
        origin: same ? payload.origin : "disk",
        line: start.line + 1,
        column: start.character + 1,
        endColumn: (end.line === start.line ? end.character : start.character) + 1,
        text: files[shown].split("\n")[start.line] ?? "",
      });
    }
    return { targets, files };
  },
});
