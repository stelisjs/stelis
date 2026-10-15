import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp, type TestAppOptions } from "stelisjs/testing";
import config from "../config.ts";
import { LoadDiff, OpenReview } from "../commands/commands.ts";
import type { UiAction } from "../ui/reviewer/store/actions.ts";
import { commandsFor } from "../ui/reviewer/store/commands.ts";
import { initialState, reviewer, type State } from "../ui/reviewer/store/reducer.ts";
import { useLoad } from "../ui/reviewer/topbar/TopBar.tsx";
import { readHook } from "./render.ts";

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function open(steps: TestAppOptions["steps"]) {
  app = await testApp(config, { steps });
  const opened = await app.send(
    OpenReview.create({ repo: "/Users/me/git/app", mode: "commit", refs: { commit: "abc123" } }),
  );
  return (opened.result as { reviewId: string }).reviewId;
}

const loadOf = (state: State) => readHook(state, useLoad);

const viewing = (reviewId: string, ...actions: UiAction[]) =>
  [{ type: "reviewSelected", reviewId } as UiAction, ...actions].reduce(reviewer, initialState);

describe("loading a diff", () => {
  test("loads until the review's DiffLoaded arrives", async () => {
    const reviewId = await open(() => ({
      parts: [{ part: "diff", patchFile: "diff.patch", files: [] }],
    }));
    const requested = viewing(reviewId, { type: "loadRequested", reviewId });
    expect(loadOf(await app.fold(reviewer, requested)).loading).toBe(true);
    await app.send(LoadDiff.create({ reviewId }));
    expect(loadOf(await app.fold(reviewer, requested)).loading).toBe(false);
  });

  test("a failed load ends the loading too", async () => {
    const reviewId = await open(() => {
      throw new Error("unknown revision abc123");
    });
    const requested = viewing(reviewId, { type: "loadRequested", reviewId });
    await app.send(LoadDiff.create({ reviewId }));
    expect(loadOf(await app.fold(reviewer, requested)).loading).toBe(false);
  });

  test("a load for another review does not show on this one", async () => {
    const reviewId = await open(() => ({ parts: [] }));
    const requested = viewing(reviewId, { type: "loadRequested", reviewId: "another" });
    expect(loadOf(await app.fold(reviewer, requested))).toEqual({ loading: false });
  });

  test("a rejected LoadDiff stops loading and shows why", async () => {
    await open(() => ({ parts: [] }));
    const missing = crypto.randomUUID();
    const dispatched: UiAction[] = [];
    await commandsFor(app.send, (action) => dispatched.push(action)).reload(missing);
    expect(loadOf(viewing(missing, ...dispatched))).toMatchObject({
      loading: false,
      failure: expect.any(String),
    });
  });
});
