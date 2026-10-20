import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp, type TestAppOptions } from "stelisjs/testing";
import config from "../config.ts";
import { LoadDiff, OpenReview, ReloadDiff } from "../commands/commands.ts";
import { LoadRequested, ReviewSelected } from "../events/events.ts";
import { initial, type StoreEvent } from "../ui/reviewer/store/state.ts";
import { currentLoad } from "../ui/reviewer/topbar/TopBar.tsx";
import { apply, dispatch, foldStore } from "./store.ts";

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function open(steps: TestAppOptions["steps"]) {
  app = await testApp(config, { steps });
  const opened = await app.send(
    OpenReview.create({ repo: "me/app", mode: "commit", refs: { commit: "abc123" } }),
  );
  return (opened.result as { reviewId: string }).reviewId;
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
    expect(currentLoad(await foldStore(app, requested)).loading).toBe(true);
    await app.send(LoadDiff.create({ reviewId }));
    expect(currentLoad(await foldStore(app, requested)).loading).toBe(false);
  });

  test("a failed load ends the loading too", async () => {
    const reviewId = await open(() => {
      throw new Error("unknown revision abc123");
    });
    const requested = viewing(reviewId, LoadRequested.create({ reviewId }));
    await app.send(LoadDiff.create({ reviewId }));
    expect(currentLoad(await foldStore(app, requested)).loading).toBe(false);
  });

  test("a load for another review does not show on this one", async () => {
    const reviewId = await open(() => ({ parts: [] }));
    const another = crypto.randomUUID();
    const requested = viewing(reviewId, LoadRequested.create({ reviewId: another }));
    expect(currentLoad(await foldStore(app, requested))).toEqual({ loading: false });
  });

  test("a rejected LoadDiff stops loading and shows why", async () => {
    await open(() => ({ parts: [] }));
    const missing = crypto.randomUUID();
    const state = await dispatch(app, viewing(missing), ReloadDiff.create({ reviewId: missing }));
    expect(currentLoad(state)).toMatchObject({
      loading: false,
      failure: expect.any(String),
    });
  });
});
