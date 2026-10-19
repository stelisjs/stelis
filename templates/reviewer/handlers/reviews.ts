import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineHandler } from "stelisjs";
import { ListRefs, OpenReview, ReadReviewPatch } from "../commands/commands.ts";
import { ReviewOpened } from "../events/events.ts";
import { reviewProjection } from "../events/projection.ts";
import { listRefs as readRefs } from "../scripts/review-git.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

export const openReview = defineHandler({
  trigger: OpenReview,
  handler: async ({ payload }, { emit }) => {
    const { repo, mode, refs } = OpenReview.schema.parse(payload);
    if (!isAbsolute(repo)) throw new Error("The repository path must be absolute.");
    if (mode === "commit" && !refs.commit) throw new Error("A commit review needs a commit.");
    if (mode === "range" && (!refs.base || !refs.head))
      throw new Error("A range review needs a base and a head.");
    if (mode === "pr" && !refs.pr) throw new Error("A pull request review needs its number.");
    const reviewId = randomUUID();
    const kept =
      mode === "commit"
        ? { commit: refs.commit }
        : mode === "range"
          ? { base: refs.base, head: refs.head }
          : mode === "pr"
            ? { pr: refs.pr }
            : {};
    await emit(
      ReviewOpened.create({ reviewId, repo, mode, refs: kept, openedAt: new Date().toISOString() }),
    );
    return { reviewId };
  },
});

export const listRefs = defineHandler({
  trigger: ListRefs,
  handler: async ({ payload }) => ({ ...(await readRefs(payload.repo)) }),
});

export const readReviewPatch = defineHandler({
  trigger: ReadReviewPatch,
  handler: async ({ payload }, { fold }) => {
    const { reviewId, snapshotId, part } = payload;
    const snapshot = (await fold(reviewProjection)).reviews[reviewId]?.snapshot;
    if (snapshot?.snapshotId !== snapshotId)
      throw new Error("That snapshot is not the review's current one. Reload the review.");
    const loaded = snapshot.parts.find((candidate) => candidate.part === part);
    if (!loaded) throw new Error(`The snapshot has no ${part} part.`);
    return { patch: await readFile(resolve(projectRoot, loaded.patchFile), "utf8") };
  },
});
