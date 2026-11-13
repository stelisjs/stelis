import { randomUUID } from "node:crypto";
import { defineHandler, shellQuote, StepCancelled } from "stelisjs";
import { z } from "zod";
import { LoadDiff } from "../commands/commands.ts";
import { DiffLoaded, DiffLoadFailed, GuidesOutdated, PullRequestRead } from "../events/events.ts";
import { reviewProjection, type Review } from "../events/projection.ts";
import { PartSnapshot, PullRequest } from "../events/schema.ts";
import { readPart } from "./reviews.ts";

export function diffCommand(review: Review, out: string): string {
  const { commit, base, head, pr } = review.refs;
  const flags: [string, string | undefined][] = [
    ["--repo", review.repo],
    ["--dir", review.dir],
    ["--mode", review.mode],
    ["--commit", review.mode === "commit" ? commit : undefined],
    ["--base", review.mode === "range" ? base : undefined],
    ["--head", review.mode === "range" ? head : undefined],
    ["--pr", review.mode === "pr" ? pr?.toString() : undefined],
    ["--out", out],
  ];
  return [
    "node scripts/review-git.ts diff",
    ...flags.flatMap(([flag, value]) => (value === undefined ? [] : [flag, shellQuote(value)])),
  ].join(" ");
}

export const loadDiff = defineHandler({
  trigger: LoadDiff,
  handler: async ({ payload }, { getState, execute, emit }) => {
    const { reviewId } = payload;
    const review = (await getState(reviewProjection)).reviews[reviewId];
    if (!review) {
      throw new Error(`There is no review ${reviewId}.`);
    }
    const snapshotId = randomUUID();
    try {
      const loaded = await execute({
        command: diffCommand(review, `.stelis/reviews/${reviewId}/${snapshotId}`),
        result: { parts: z.array(PartSnapshot), pullRequest: PullRequest.optional() },
      });
      if (loaded.status === "failed") {
        await emit(DiffLoadFailed.create({ reviewId, reason: failure(loaded) }));
        return;
      }
      const { parts, pullRequest } = loaded;
      if (pullRequest) {
        await emit(PullRequestRead.create({ reviewId, pullRequest }));
      }
      const loadedAt = new Date().toISOString();
      await emit(DiffLoaded.create({ reviewId, snapshotId, loadedAt, parts }));
      const guideIds = Object.values(review.guides)
        .filter((guide) => !guide.outdated)
        .map((guide) => guide.guideId);
      if (guideIds.length && !(await samePatches(review.snapshot?.parts ?? [], parts))) {
        await emit(GuidesOutdated.create({ reviewId, guideIds }));
      }
    } catch (error) {
      await emit(DiffLoadFailed.create({ reviewId, reason: reason(error) }));
    }
  },
});

async function samePatches(
  before: readonly PartSnapshot[],
  after: readonly PartSnapshot[],
): Promise<boolean> {
  if (before.length !== after.length) {
    return false;
  }
  try {
    for (const part of after) {
      const earlier = before.find((candidate) => candidate.part === part.part);
      if (!earlier || (await readPart(earlier)) !== (await readPart(part))) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function failure(report: Record<string, unknown>): string {
  if (typeof report["reason"] === "string") {
    return report["reason"];
  }
  return typeof report["exitCode"] === "number"
    ? `The diff exited with code ${report["exitCode"]}.`
    : "The diff failed.";
}

function reason(error: unknown): string {
  if (error instanceof StepCancelled) {
    return error.data.reason;
  }
  return error instanceof Error ? error.message : String(error);
}
