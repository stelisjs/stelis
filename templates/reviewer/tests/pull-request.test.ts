import { describe, expect, test } from "vitest";
import {
  dispatch,
  expectProjection,
  expectRejected,
  state,
  steps,
  type TestStep,
} from "stelisjs/testing";
import { LoadDiff, OpenPullRequest, OpenReview } from "../commands/commands.ts";
import { FileSelected, ReviewSelected } from "../events/events.ts";
import { reviewProjection } from "../events/projection.ts";
import type { PartSnapshot, PullRequest } from "../events/schema.ts";
import { reviewLabel } from "../ui/reviewer/topbar/TopBar.tsx";
import { initial } from "../ui/reviewer/store/state.ts";
import { apply, foldStore, uiDispatch } from "./store.ts";

const repo = "me/app";
const parts: PartSnapshot[] = [
  {
    part: "diff",
    patchFile: ".stelis/reviews/r/s/diff.patch",
    files: [{ path: "src/auth.ts", status: "modified", additions: 2, deletions: 0 }],
    trees: { deletions: "index", additions: "worktree" },
  },
];
const pullRequest: PullRequest = {
  number: 42,
  title: "Add session expiry",
  body: "Sessions now expire after an hour.",
  url: "https://github.com/me/app/pull/42",
  author: "me",
  base: "main",
  head: "feature/expiry",
};

async function openPullRequest() {
  const ran: TestStep[] = [];
  steps((step) => {
    ran.push(step);
    return { parts, pullRequest };
  });
  const { reviewId } = await dispatch(OpenReview, { repo, mode: "pr", refs: { pr: 42 } });
  await dispatch(LoadDiff, { reviewId });
  return { reviewId, ran };
}

describe("reviewing a pull request", () => {
  test("the diff step checks out the pull request and the review records it", async () => {
    const { reviewId, ran } = await openPullRequest();
    expect(ran.map((step) => step.command)).toEqual([
      expect.stringMatching(
        /review-git\.ts diff --repo me\/app --dir \S+\/me\/app\/pr-42 --mode pr --pr 42 --out /,
      ),
    ]);
    expectProjection(reviewProjection, {
      reviews: { [reviewId]: { mode: "pr", refs: { pr: 42 }, pullRequest, snapshot: { parts } } },
    });
    expect(reviewLabel(state(reviewProjection).reviews[reviewId]!)).toBe(
      "app · #42 Add session expiry",
    );
  });

  test("a pull request review without a number is rejected", async () => {
    await expectRejected(OpenReview, { repo, mode: "pr", refs: {} });
  });

  test("opening the pull request clears the selected file, and selecting a file closes it", async () => {
    const { reviewId } = await openPullRequest();
    const viewing = foldStore(apply(initial, ReviewSelected.create({ reviewId })));
    const file = { treePath: "src/auth.ts", part: "diff" as const, path: "src/auth.ts" };
    const selected = apply(viewing, FileSelected.create({ file }));
    const opened = await uiDispatch(selected, OpenPullRequest.create({}));
    expect(opened.sidebar).toMatchObject({ pullRequest: true, selected: undefined });
    const back = apply(opened, FileSelected.create({ file }));
    expect(back.sidebar).toMatchObject({ pullRequest: false, selected: file });
  });
});
