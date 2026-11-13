import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineHandler } from "stelisjs";
import { CheckPullRequest, ListRefs, OpenReview, ReadReviewPatch } from "../commands/commands.ts";
import { ReviewOpened } from "../events/events.ts";
import { reviewProjection } from "../events/projection.ts";
import { gitHubRepo, type Mode, type PartSnapshot, type Refs } from "../events/schema.ts";
import { findReview } from "./chunks.ts";
import { pullRequestHead, listRefs as readRefs } from "../scripts/review-git.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

export const reviewsDir = process.env["REVIEWS_DIR"] ?? join(homedir(), "reviews");

export function readPart({ patchFile }: PartSnapshot): Promise<string> {
  return readFile(resolve(projectRoot, patchFile), "utf8");
}

const safe = (ref: string) => ref.replace(/[^\w.-]+/g, "-");

function folderOf(mode: Mode, refs: Refs): string {
  if (mode === "pr") {
    return `pr-${refs.pr}`;
  }
  if (mode === "commit") {
    return `commit-${safe(refs.commit ?? "")}`;
  }
  return `${safe(refs.base ?? "")}...${safe(refs.head ?? "")}`;
}

function reviewedRepo(input: string, mode: Mode): string {
  if (mode === "working") {
    if (!isAbsolute(input)) {
      throw new Error("A working tree review needs an absolute path.");
    }
    return input;
  }
  const repo = gitHubRepo(input);
  if (!repo) {
    throw new Error("Name the GitHub repository as owner/name.");
  }
  return repo;
}

export const openReview = (reviewsDir: string) =>
  defineHandler({
    trigger: OpenReview,
    handler: async ({ payload }, { emit }) => {
      const { mode, refs } = OpenReview.schema.parse(payload);
      const repo = reviewedRepo(payload.repo, mode);
      if (mode === "commit" && !refs.commit) {
        throw new Error("A commit review needs a commit.");
      }
      if (mode === "range" && (!refs.base || !refs.head)) {
        throw new Error("A range review needs a base and a head.");
      }
      if (mode === "pr" && !refs.pr) {
        throw new Error("A pull request review needs its number.");
      }
      const reviewId = randomUUID();
      const kept =
        mode === "commit"
          ? { commit: refs.commit }
          : mode === "range"
            ? { base: refs.base, head: refs.head }
            : mode === "pr"
              ? { pr: refs.pr }
              : {};
      const dir = mode === "working" ? repo : join(reviewsDir, repo, folderOf(mode, kept));
      await emit(
        ReviewOpened.create({
          reviewId,
          repo,
          dir,
          mode,
          refs: kept,
          openedAt: new Date().toISOString(),
        }),
      );
      return { reviewId };
    },
  });

export const listRefs = defineHandler({
  trigger: ListRefs,
  handler: async ({ payload }) => {
    const repo = gitHubRepo(payload.repo);
    if (!repo) {
      throw new Error("Name the GitHub repository as owner/name.");
    }
    return { ...(await readRefs(repo)) };
  },
});

export const readReviewPatch = defineHandler({
  trigger: ReadReviewPatch,
  handler: async ({ payload }, { getState }) => {
    const { reviewId, snapshotId, part } = payload;
    const snapshot = (await getState(reviewProjection)).reviews[reviewId]?.snapshot;
    if (snapshot?.snapshotId !== snapshotId) {
      throw new Error("That snapshot is not the review's current one. Reload the review.");
    }
    const loaded = snapshot.parts.find((candidate) => candidate.part === part);
    if (!loaded) {
      throw new Error(`The snapshot has no ${part} part.`);
    }
    return { patch: await readPart(loaded) };
  },
});

export const checkPullRequest = defineHandler({
  trigger: CheckPullRequest,
  handler: async ({ payload }, { getState }) => {
    const review = await findReview(getState, payload.reviewId);
    if (review.mode !== "pr" || !review.refs.pr) {
      throw new Error("The review is not of a pull request.");
    }
    return { head: await pullRequestHead(review.repo, review.refs.pr) };
  },
});
