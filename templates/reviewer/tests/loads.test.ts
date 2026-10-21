import { describe, expect, test } from "vitest";
import { dispatch, steps } from "stelisjs/testing";
import { LoadDiff, OpenReview, ReloadDiff } from "../commands/commands.ts";
import { LoadRequested, ReviewSelected } from "../events/events.ts";
import { initial, type StoreEvent } from "../ui/reviewer/store/state.ts";
import { currentLoad } from "../ui/reviewer/topbar/TopBar.tsx";
import { apply, foldStore, uiDispatch } from "./store.ts";

async function open(script: Parameters<typeof steps>[0]) {
  steps(script);
  const { reviewId } = await dispatch(OpenReview, {
    repo: "me/app",
    mode: "commit",
    refs: { commit: "abc123" },
  });
  return reviewId;
}

const viewing = (reviewId: string, ...events: StoreEvent[]) =>
  apply(initial, ReviewSelected.create({ reviewId }), ...events);

describe("loading a diff", () => {
  test("loads until the review's DiffLoaded arrives", async () => {
    const reviewId = await open(() => ({
      parts: [
        {
          part: "diff",
          patchFile: "diff.patch",
          files: [],
          trees: { deletions: "index", additions: "worktree" },
        },
      ],
    }));
    const requested = viewing(reviewId, LoadRequested.create({ reviewId }));
    expect(currentLoad(foldStore(requested)).loading).toBe(true);
    await dispatch(LoadDiff, { reviewId });
    expect(currentLoad(foldStore(requested)).loading).toBe(false);
  });

  test("a failed load ends the loading too", async () => {
    const reviewId = await open(() => {
      throw new Error("unknown revision abc123");
    });
    const requested = viewing(reviewId, LoadRequested.create({ reviewId }));
    await dispatch(LoadDiff, { reviewId });
    expect(currentLoad(foldStore(requested)).loading).toBe(false);
  });

  test("a load for another review does not show on this one", async () => {
    const reviewId = await open(() => ({ parts: [] }));
    const another = crypto.randomUUID();
    const requested = viewing(reviewId, LoadRequested.create({ reviewId: another }));
    expect(currentLoad(foldStore(requested))).toEqual({ loading: false });
  });

  test("a rejected LoadDiff stops loading and shows why", async () => {
    await open(() => ({ parts: [] }));
    const missing = crypto.randomUUID();
    const state = await uiDispatch(viewing(missing), ReloadDiff.create({ reviewId: missing }));
    expect(currentLoad(state)).toMatchObject({
      loading: false,
      failure: expect.any(String),
    });
  });
});
