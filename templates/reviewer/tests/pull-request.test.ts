import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp, type TestStep } from "stelisjs/testing";
import config from "../config.ts";
import { LoadDiff, OpenPullRequest, OpenReview } from "../commands/commands.ts";
import { FileSelected, ReviewSelected } from "../events/events.ts";
import { reviewProjection } from "../events/projection.ts";
import type { PartSnapshot, PullRequest } from "../events/schema.ts";
import { reviewLabel } from "../ui/reviewer/topbar/TopBar.tsx";
import { initial } from "../ui/reviewer/store/state.ts";
import { apply, dispatch, foldStore } from "./store.ts";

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

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function openPullRequest() {
  const steps: TestStep[] = [];
  app = await testApp(config, {
    steps: (step) => {
      steps.push(step);
      return { parts, pullRequest };
    },
  });
  const open = await app.send(OpenReview.create({ repo, mode: "pr", refs: { pr: 42 } }));
  const { reviewId } = open.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  return { reviewId, steps };
}

describe("reviewing a pull request", () => {
  test("the diff step checks out the pull request and the review records it", async () => {
    const { reviewId, steps } = await openPullRequest();
    expect(steps.map((step) => step.command)).toEqual([
      expect.stringMatching(
        /review-git\.ts diff --repo me\/app --dir \S+\/me\/app\/pr-42 --mode pr --pr 42 --out /,
      ),
    ]);
    const review = (await app.fold(reviewProjection)).reviews[reviewId]!;
    expect(review).toMatchObject({
      mode: "pr",
      refs: { pr: 42 },
      pullRequest,
      snapshot: { parts },
    });
    expect(reviewLabel(review)).toBe("app · #42 Add session expiry");
  });

  test("a pull request review without a number is rejected", async () => {
    app = await testApp(config);
    const outcome = await app.send(OpenReview.create({ repo, mode: "pr", refs: {} }));
    expect(outcome.status).toBe("rejected");
  });

  test("opening the pull request clears the selected file, and selecting a file closes it", async () => {
    const { reviewId } = await openPullRequest();
    const viewing = await foldStore(app, apply(initial, ReviewSelected.create({ reviewId })));
    const file = { treePath: "src/auth.ts", part: "diff" as const, path: "src/auth.ts" };
    const selected = apply(viewing, FileSelected.create({ file }));
    const opened = await dispatch(app, selected, OpenPullRequest.create({}));
    expect(opened.sidebar).toMatchObject({ pullRequest: true, selected: undefined });
    const back = apply(opened, FileSelected.create({ file }));
    expect(back.sidebar).toMatchObject({ pullRequest: false, selected: file });
  });
});
