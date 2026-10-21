import { describe, expect, test } from "vitest";
import { dispatch, steps } from "stelisjs/testing";
import { LoadDiff, OpenReview } from "../commands/commands.ts";
import { PullRequestChecked, ReviewSelected } from "../events/events.ts";
import type { Mode, Refs } from "../events/schema.ts";
import { newCommits } from "../ui/reviewer/topbar/TopBar.tsx";
import { apply, foldStore } from "./store.ts";

const loadedHead = "a".repeat(40);
const newerHead = "b".repeat(40);

async function viewing(mode: Mode, refs: Refs) {
  steps(() => ({
    parts: [
      {
        part: "diff",
        patchFile: "diff.patch",
        files: [],
        trees: { deletions: "c".repeat(40), additions: loadedHead },
      },
    ],
  }));
  const { reviewId } = await dispatch(OpenReview, { repo: "me/app", mode, refs });
  await dispatch(LoadDiff, { reviewId });
  return { reviewId, state: apply(foldStore(), ReviewSelected.create({ reviewId })) };
}

describe("syncing a pull request", () => {
  test("offers a sync once GitHub's head differs from the loaded one", async () => {
    const { reviewId, state } = await viewing("pr", { pr: 7 });
    expect(newCommits(state)).toBe(false);
    expect(
      newCommits(apply(state, PullRequestChecked.create({ reviewId, head: loadedHead }))),
    ).toBe(false);
    expect(newCommits(apply(state, PullRequestChecked.create({ reviewId, head: newerHead })))).toBe(
      true,
    );
  });

  test("a review of one commit never offers it", async () => {
    const { reviewId, state } = await viewing("commit", { commit: "abc123" });
    expect(newCommits(apply(state, PullRequestChecked.create({ reviewId, head: newerHead })))).toBe(
      false,
    );
  });
});
