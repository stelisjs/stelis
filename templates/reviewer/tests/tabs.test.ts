import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { testApp, type FakeBot, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import { CreateChunk, LoadDiff, MoveChunk, OpenReview } from "../commands/commands.ts";
import type { Category, Mode, Part, Side } from "../events/schema.ts";
import {
  findFile,
  rangesFromSelection,
  type PatchFile,
} from "../ui/reviewer/shared/patch-model.ts";
import { useExplainTab } from "../ui/reviewer/sidebar/explain/ExplainTab.tsx";
import { useReviewDiff, useReviewTab } from "../ui/reviewer/sidebar/review/ReviewTab.tsx";
import { useTabs } from "../ui/reviewer/sidebar/Sidebar.tsx";
import type { UiAction } from "../ui/reviewer/store/actions.ts";
import type { TreeFile } from "../ui/reviewer/store/chunks.ts";
import { readPatches } from "../ui/reviewer/store/commands.ts";
import { useChunks } from "../ui/reviewer/store/hooks.ts";
import { initialState, reviewer, type Tab } from "../ui/reviewer/store/reducer.ts";
import { explainer } from "./bots.ts";
import { readHook } from "./render.ts";

const auth = [
  "diff --git a/src/auth.ts b/src/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/src/auth.ts",
  "+++ b/src/auth.ts",
  "@@ -10,3 +10,5 @@ export function login() {",
  " const a = 1;",
  "+const b = 2;",
  "+const c = 3;",
  " const d = 4;",
  " const e = 5;",
];
const session = (ttl: number) => [
  "diff --git a/src/session.ts b/src/session.ts",
  "new file mode 100644",
  "index 0000000..3333333",
  "--- /dev/null",
  "+++ b/src/session.ts",
  "@@ -0,0 +1,2 @@",
  "+export const session = {};",
  `+export const ttl = ${ttl};`,
];

let dir: string;
let app: TestApp;
let reviewId: string;
let patches: Partial<Record<Part, string[]>>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reviewer-workspace-"));
});

afterEach(async () => {
  await app?.stop();
  await rm(dir, { recursive: true, force: true });
});

async function open(
  mode: Mode,
  files: Partial<Record<Part, string[]>>,
  bots: Record<string, FakeBot> = { explainer },
) {
  patches = files;
  app = await testApp(config, {
    bots,
    steps: async ({ runId }) => ({
      parts: await Promise.all(
        Object.entries(patches).map(async ([part, lines]) => {
          const patchFile = join(dir, `${runId}-${part}.patch`);
          await writeFile(patchFile, `${lines.join("\n")}\n`);
          return { part, patchFile, files: [] };
        }),
      ),
    }),
  });
  const refs = mode === "commit" ? { commit: "abc123" } : {};
  const opened = await app.send(OpenReview.create({ repo: "/Users/me/git/app", mode, refs }));
  reviewId = (opened.result as { reviewId: string }).reviewId;
  await app.send(LoadDiff.create({ reviewId }));
}

async function screen(tab: Tab = "review") {
  await app.settled();
  const folded = await app.fold(reviewer, initialState);
  const snapshot = folded.reviews.reviews[reviewId]!.snapshot!;
  const { snapshotId } = snapshot;
  const files = await readPatches(app.send, reviewId, snapshot);
  const actions: UiAction[] = [
    { type: "reviewSelected", reviewId },
    { type: "tabChosen", tab },
    { type: "patchesRequested", snapshotId },
    { type: "patchesRead", snapshotId, files },
  ];
  const state = actions.reduce(reviewer, folded);
  const tabs = readHook(state, useTabs);
  return {
    state,
    files,
    snapshotId,
    chunks: readHook(state, useChunks),
    review: readHook(state, useReviewTab),
    explain: readHook(state, useExplainTab),
    counts: Object.fromEntries(tabs.map(({ id, count }) => [id, count])),
    dots: Object.fromEntries(
      tabs.filter(({ id }) => id !== "review").map(({ id, dot }) => [id, dot]),
    ),
  };
}

const diffOf = (
  { state }: Awaited<ReturnType<typeof screen>>,
  file: TreeFile | undefined,
  inDone = false,
) => readHook(reviewer(state, { type: "fileSelected", file: file!, inDone }), useReviewDiff);

async function sort(path: string, side: Side, start: number, end: number, category: Category) {
  const { files, snapshotId } = await screen();
  const file = findFile(files, "diff", path)!;
  const ranges = rangesFromSelection(file, { side, start, end });
  const outcome = await app.send(CreateChunk.create({ reviewId, snapshotId, category, ranges }));
  return (outcome.result as { chunkId: string }).chunkId;
}

const paths = (files: readonly { treePath: string }[]) => files.map((file) => file.treePath);
const lines = (files: readonly PatchFile[], path: string) =>
  findFile(files, "diff", path)?.hunks.flatMap((hunk) =>
    hunk.lines.filter((line) => line.kind !== "context").map((line) => line.text),
  );

describe("the review tree", () => {
  test("lists every changed file before anything is sorted", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    const { review, counts } = await screen();
    const { tree, doneTree } = review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(doneTree).toEqual([]);
    expect(counts).toEqual({ review: 2, explain: 0, refactor: 0 });
  });

  test("a file marked done in full moves to the done tree", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    const { review, counts } = await screen();
    const { tree, doneTree } = review;
    expect(paths(tree)).toEqual(["src/auth.ts"]);
    expect(paths(doneTree)).toEqual(["src/session.ts"]);
    expect(counts.review).toBe(1);
  });

  test("a file sorted in part stays in review with only its unsorted lines", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 11, "done");
    const { tree, left, done } = (await screen()).review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(lines(left, "src/auth.ts")).toEqual(["+const c = 3;"]);
    expect(lines(done, "src/auth.ts")).toEqual(["+const b = 2;"]);
  });

  test("a working review files each change under its part", async () => {
    await open("working", { staged: auth, unstaged: session(60) });
    expect(paths((await screen()).review.tree)).toEqual([
      "staged/src/auth.ts",
      "unstaged/src/session.ts",
    ]);
  });

  test("moving a done chunk back to review returns its file", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    const chunkId = await sort("src/session.ts", "additions", 1, 2, "done");
    await app.send(MoveChunk.create({ reviewId, chunkId, category: "review" }));
    const { tree, doneTree } = (await screen()).review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(doneTree).toEqual([]);
  });

  test("a chunk whose lines changed in a reloaded diff is stale and its file returns", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    patches = { diff: [...auth, ...session(120)] };
    await app.send(LoadDiff.create({ reviewId }));
    const { review, chunks } = await screen();
    const { tree, doneTree } = review;
    expect(chunks.map((view) => view.stale)).toEqual([true]);
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(doneTree).toEqual([]);
  });
});

describe("the selected file's diff", () => {
  test("in review, sorted lines show as accepted and the rest as changes", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 11, "done");
    const current = await screen();
    const diff = diffOf(current, current.review.tree[0]);
    expect(diff!.hunks[0]!.lines.map(({ text, accepted }) => [text, accepted ?? false])).toEqual([
      [" const a = 1;", false],
      [" const b = 2;", true],
      ["+const c = 3;", false],
      [" const d = 4;", false],
      [" const e = 5;", false],
    ]);
  });

  test("in the done tree, only the done lines show as changes", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 11, "done");
    const current = await screen();
    const diff = diffOf(current, current.review.doneTree[0], true);
    expect(lines([diff!], "src/auth.ts")).toEqual(["+const b = 2;"]);
  });

  test("a file with nothing left to review shows no diff in review", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    const current = await screen();
    expect(diffOf(current, current.review.doneTree[0])).toBeUndefined();
  });
});

describe("the explain tab", () => {
  test("lists the explained lines, and the dot turns done once the explainer answers", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 12, "explain");
    const { explain, counts, dots, chunks } = await screen();
    const { tree, shown } = explain;
    expect(paths(tree)).toEqual(["src/auth.ts"]);
    expect(lines(shown, "src/auth.ts")).toEqual(["+const b = 2;", "+const c = 3;"]);
    expect(counts).toEqual({ review: 1, explain: 1, refactor: 0 });
    expect(dots).toEqual({ explain: "done", refactor: undefined });
    expect(chunks[0]!.chunk.requests[0]!.body).toMatch(/^Explains /);
  });

  test("the dot shows running while the explainer works, and done once it answers", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    await open(
      "commit",
      { diff: auth },
      {
        explainer: async (session) => {
          await busy;
          await explainer(session);
        },
      },
    );
    await sort("src/auth.ts", "additions", 11, 12, "explain");
    expect((await screen()).dots.explain).toBe("running");
    release();
    expect((await screen()).dots.explain).toBe("done");
  });
});
