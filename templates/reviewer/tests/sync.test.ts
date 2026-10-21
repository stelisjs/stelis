import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import { LoadDiff, OpenReview } from "../commands/commands.ts";
import { PullRequestChecked, ReviewSelected } from "../events/events.ts";
import type { Mode, Refs } from "../events/schema.ts";
import { newCommits } from "../ui/reviewer/topbar/TopBar.tsx";
import { apply, foldStore } from "./store.ts";

const loadedHead = "a".repeat(40);
const newerHead = "b".repeat(40);

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function viewing(mode: Mode, refs: Refs) {
  app = await testApp(config, {
    steps: () => ({
      parts: [
        {
          part: "diff",
          patchFile: "diff.patch",
          files: [],
          trees: { deletions: "c".repeat(40), additions: loadedHead },
        },
      ],
    }),
  });
  const opened = await app.send(OpenReview.create({ repo: "me/app", mode, refs }));
  const { reviewId } = opened.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  return { reviewId, state: apply(await foldStore(app), ReviewSelected.create({ reviewId })) };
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
