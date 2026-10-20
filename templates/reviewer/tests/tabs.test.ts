import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { testApp, type FakeBot, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  ReadPatches,
  ReturnLines,
  SortLines,
  UnsortLines,
} from "../commands/commands.ts";
import {
  FileSelected,
  QuestionOpened,
  RangesAdded,
  ReviewSelected,
  TabChosen,
} from "../events/events.ts";
import type { Category, Mode, Part, Side, Tab, TreeFile } from "../events/schema.ts";
import {
  acceptOthers,
  changeBlocks,
  findFile,
  parsePatch,
  rangesFromSelection,
  type PatchFile,
} from "../ui/reviewer/shared/patch-model.ts";
import { agentTab } from "../ui/reviewer/sidebar/agent/AgentTab.tsx";
import { doneRanges, reviewDiff, reviewTab } from "../ui/reviewer/sidebar/review/ReviewTab.tsx";
import { tabs } from "../ui/reviewer/sidebar/Sidebar.tsx";
import { chunkViews } from "../ui/reviewer/store/selectors.ts";
import { agent } from "./bots.ts";
import { apply, dispatch, foldStore } from "./store.ts";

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
const edit = [
  "diff --git a/src/edit.ts b/src/edit.ts",
  "index 4444444..5555555 100644",
  "--- a/src/edit.ts",
  "+++ b/src/edit.ts",
  "@@ -1,2 +1,3 @@",
  "-const x = 1;",
  "+const x = 2;",
  "+const z = 4;",
  " const y = 3;",
];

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
  bots: Record<string, FakeBot> = { agent },
) {
  patches = files;
  app = await testApp(config, {
    bots,
    steps: async ({ runId }) => ({
      parts: await Promise.all(
        Object.entries(patches).map(async ([part, lines]) => {
          const patchFile = join(dir, `${runId}-${part}.patch`);
          await writeFile(patchFile, `${lines.join("\n")}\n`);
          return {
            part,
            patchFile,
            files: [],
            trees: { deletions: "index", additions: "worktree" },
          };
        }),
      ),
    }),
  });
  const refs = mode === "commit" ? { commit: "abc123" } : {};
  const opened = await app.send(
    OpenReview.create({ repo: mode === "working" ? "/Users/me/git/app" : "me/app", mode, refs }),
  );
  reviewId = (opened.result as { reviewId: string }).reviewId;
  await app.send(LoadDiff.create({ reviewId }));
}

async function screen(tab: Tab = "review") {
  await app.settled();
  const folded = await foldStore(app);
  const { snapshotId, parts } = folded.reviews.reviews[reviewId]!.snapshot!;
  const viewing = apply(folded, ReviewSelected.create({ reviewId }), TabChosen.create({ tab }));
  const state = await dispatch(
    app,
    viewing,
    ReadPatches.create({ reviewId, snapshotId, parts: parts.map(({ part }) => part) }),
  );
  const shown = tabs(state);
  return {
    state,
    files: state.patches.files,
    snapshotId,
    chunks: chunkViews(state),
    review: reviewTab(state),
    agent: agentTab(state),
    counts: Object.fromEntries(shown.map(({ id, count }) => [id, count])),
    dots: Object.fromEntries(
      shown.filter(({ id }) => id !== "review").map(({ id, dot }) => [id, dot]),
    ),
  };
}

const diffOf = ({ state }: Awaited<ReturnType<typeof screen>>, file: TreeFile | undefined) =>
  reviewDiff(apply(state, FileSelected.create({ file: file! })));

async function sort(
  path: string,
  side: Side,
  start: number,
  end: number,
  category: Category,
  prompt?: string,
) {
  const { files, snapshotId } = await screen();
  const file = findFile(files, "diff", path)!;
  const ranges = rangesFromSelection(file, { side, start, end });
  const outcome = await app.send(
    CreateChunk.create({ reviewId, snapshotId, category, ranges, prompt }),
  );
  return (outcome.result as { chunkId: string }).chunkId;
}

const paths = (files: readonly { treePath: string }[]) => files.map((file) => file.treePath);
const doneLines = ({ state }: Awaited<ReturnType<typeof screen>>) =>
  doneRanges(state).flatMap((range) => range.lines);
const lines = (files: readonly PatchFile[], path: string) =>
  findFile(files, "diff", path)?.hunks.flatMap((hunk) =>
    hunk.lines.filter((line) => line.kind !== "context").map((line) => line.text),
  );

describe("the review tree", () => {
  test("lists every changed file before anything is sorted", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    const { review, counts } = await screen();
    const { tree, done } = review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(done).toEqual([]);
    expect(counts).toEqual({ review: 2, agent: 0 });
  });

  test("a file marked done in full stays in the tree, marked done", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    const { review, counts } = await screen();
    const { tree, done } = review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(paths(done)).toEqual(["src/session.ts"]);
    expect(counts.review).toBe(1);
  });

  test("a file sorted in part is not done and keeps its unsorted lines left to review", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 11, "done");
    const current = await screen();
    const { tree, left, done } = current.review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(done).toEqual([]);
    expect(lines(left, "src/auth.ts")).toEqual(["+const c = 3;"]);
    expect(doneLines(current)).toEqual(["+const b = 2;"]);
  });

  test("lines removed by a change count as done once all of its added lines are", async () => {
    await open("commit", { diff: edit });
    await sort("src/edit.ts", "additions", 1, 2, "done");
    const current = await screen();
    expect(paths(current.review.done)).toEqual(["src/edit.ts"]);
    expect(doneLines(current)).toEqual(["+const x = 2;", "+const z = 4;", "-const x = 1;"]);
  });

  test("lines removed by a change stay in review while some of its added lines are", async () => {
    await open("commit", { diff: edit });
    await sort("src/edit.ts", "additions", 1, 1, "done");
    const current = await screen();
    expect(current.review.done).toEqual([]);
    expect(lines(current.review.left, "src/edit.ts")).toEqual(["-const x = 1;", "+const z = 4;"]);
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
    const { tree, done } = (await screen()).review;
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(done).toEqual([]);
  });

  test("a chunk whose lines changed in a reloaded diff is stale and its file returns", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    patches = { diff: [...auth, ...session(120)] };
    await app.send(LoadDiff.create({ reviewId }));
    const { review, chunks } = await screen();
    const { tree, done } = review;
    expect(chunks.map((view) => view.stale)).toEqual([true]);
    expect(paths(tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(done).toEqual([]);
  });
});

describe("the selected file's diff", () => {
  test("done lines stay in the diff as changes", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 11, "done");
    const current = await screen();
    const diff = diffOf(current, current.review.tree[0]);
    expect(lines([diff!], "src/auth.ts")).toEqual(["+const b = 2;", "+const c = 3;"]);
    expect(doneLines(current)).toEqual(["+const b = 2;"]);
  });

  test("change blocks come from the patch, so an added blank line stays where the patch put it", () => {
    const [file] = parsePatch(
      "diff",
      [
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1,3 +1,4 @@",
        " a",
        " ",
        "+",
        " b",
        "@@ -20,2 +21,2 @@",
        "-old",
        "+new",
        " end",
      ].join("\n"),
    );
    const span = (start: number, end: number) => ({
      startLineNumber: start,
      endLineNumberExclusive: end,
    });
    expect(changeBlocks(file!)).toEqual([
      { original: span(3, 3), modified: span(3, 4) },
      { original: span(5, 6), modified: span(6, 7) },
    ]);
  });

  test("a file with every change done still shows its whole diff", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    const current = await screen();
    expect(lines([diffOf(current, current.review.done[0])!], "src/session.ts")).toEqual([
      "+export const session = {};",
      "+export const ttl = 60;",
    ]);
  });
});

describe("the agent tab", () => {
  test("lists the asked chunk, and the dot turns done once the agent answers", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/auth.ts", "additions", 11, 12, "agent", "What do these do?");
    const { agent, counts, dots } = await screen();
    expect(agent.chunks.map(({ chunk }) => chunk.ranges.flatMap((range) => range.lines))).toEqual([
      ["+const b = 2;", "+const c = 3;"],
    ]);
    expect(counts).toEqual({ review: 2, agent: 1 });
    expect(dots).toEqual({ agent: "done" });
    expect(agent.chunks[0]!.chunk.requests[0]).toMatchObject({
      prompt: "What do these do?",
      body: expect.stringMatching(/^Explains /),
    });
  });

  test("lists the most recently asked chunk first", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T10:00:00Z") });
    try {
      await sort("src/auth.ts", "additions", 11, 12, "agent", "First?");
      vi.setSystemTime(new Date("2026-01-01T10:05:00Z"));
      await sort("src/session.ts", "additions", 1, 2, "agent", "Second?");
    } finally {
      vi.useRealTimers();
    }
    const { agent } = await screen();
    expect(agent.chunks.map(({ chunk }) => chunk.requests[0]!.prompt)).toEqual([
      "Second?",
      "First?",
    ]);
  });

  test("asked lines stay in review until they are marked done", async () => {
    await open("commit", { diff: auth });
    await sort("src/auth.ts", "additions", 11, 12, "agent", "Why?");
    const current = await screen();
    expect(paths(current.review.tree)).toEqual(["src/auth.ts"]);
    expect(lines([diffOf(current, current.review.tree[0])!], "src/auth.ts")).toEqual([
      "+const b = 2;",
      "+const c = 3;",
    ]);
  });

  test("a chunk shows the whole new file with only its own lines as changes", async () => {
    await open("commit", { diff: auth });
    await sort("src/auth.ts", "additions", 12, 12, "agent", "Why?");
    const { files, agent } = await screen();
    const [file] = acceptOthers(
      [findFile(files, "diff", "src/auth.ts")!],
      agent.chunks[0]!.chunk.ranges,
    );
    expect(file!.hunks[0]!.lines.map(({ text }) => text)).toEqual([
      " const a = 1;",
      " const b = 2;",
      "+const c = 3;",
      " const d = 4;",
      " const e = 5;",
    ]);
  });

  test("the dot shows running while the agent works, and done once it answers", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    await open(
      "commit",
      { diff: auth },
      {
        agent: async (session) => {
          await busy;
          await agent(session);
        },
      },
    );
    await sort("src/auth.ts", "additions", 11, 12, "agent", "Why?");
    expect((await screen()).dots.agent).toBe("running");
    release();
    expect((await screen()).dots.agent).toBe("done");
  });
});

describe("sorting lines", () => {
  test("files the selection and the asked lines as one chunk, then clears both", async () => {
    await open("commit", { diff: auth });
    const { state, files, snapshotId } = await screen();
    const file = findFile(files, "diff", "src/auth.ts")!;
    const selected = rangesFromSelection(file, { side: "additions", start: 11, end: 11 });
    const asked = rangesFromSelection(file, { side: "additions", start: 12, end: 12 });
    const picked = apply(
      state,
      RangesAdded.create({ snapshotId, ranges: selected }),
      QuestionOpened.create({ snapshotId, ranges: asked }),
    );
    const ranges = [...picked.main.selection.ranges, ...picked.main.question!.ranges];
    const sorted = await dispatch(
      app,
      picked,
      SortLines.create({ reviewId, snapshotId, category: "agent", ranges, prompt: "Why?" }),
    );
    expect(sorted.main).toMatchObject({ selection: { ranges: [] }, sorting: false });
    expect(sorted.main.question).toBeUndefined();
    const { agent } = await screen();
    expect(agent.chunks.map(({ chunk }) => chunk.ranges.flatMap((range) => range.lines))).toEqual([
      ["+const b = 2;", "+const c = 3;"],
    ]);
  });

  test("a rejected chunk keeps the question open and says why", async () => {
    await open("commit", { diff: auth });
    const { state, files, snapshotId } = await screen();
    const file = findFile(files, "diff", "src/auth.ts")!;
    const ranges = rangesFromSelection(file, { side: "additions", start: 11, end: 11 });
    const question = { snapshotId, ranges };
    const picked = apply(state, QuestionOpened.create(question));
    const sorted = await dispatch(
      app,
      picked,
      SortLines.create({
        reviewId: crypto.randomUUID(),
        snapshotId,
        category: "agent",
        ranges,
        prompt: "Why?",
      }),
    );
    expect(sorted.main).toMatchObject({ question, sorting: false, sortError: expect.any(String) });
  });
});

describe("returning lines from done", () => {
  async function returnLines(path: string, side: Side, start: number, end: number) {
    const { files, snapshotId } = await screen();
    const file = findFile(files, "diff", path)!;
    const ranges = rangesFromSelection(file, { side, start, end });
    return await app.send(ReturnLines.create({ reviewId, snapshotId, ranges }));
  }

  test("returned lines go back to review and the rest of the chunk stays done", async () => {
    await open("commit", { diff: auth });
    const chunkId = await sort("src/auth.ts", "additions", 11, 12, "done");
    await returnLines("src/auth.ts", "additions", 12, 12);
    const current = await screen();
    const { review, chunks } = current;
    expect(lines(review.left, "src/auth.ts")).toEqual(["+const c = 3;"]);
    expect(doneLines(current)).toEqual(["+const b = 2;"]);
    expect(chunks.map((view) => [view.chunk.chunkId, view.chunk.ranges])).toEqual([
      [chunkId, [expect.objectContaining({ start: 11, end: 11, lines: ["+const b = 2;"] })]],
    ]);
  });

  test("returning every line of a chunk removes it and its file is no longer done", async () => {
    await open("commit", { diff: [...auth, ...session(60)] });
    await sort("src/session.ts", "additions", 1, 2, "done");
    await returnLines("src/session.ts", "additions", 1, 2);
    const { review, chunks } = await screen();
    expect(paths(review.tree)).toEqual(["src/auth.ts", "src/session.ts"]);
    expect(review.done).toEqual([]);
    expect(chunks).toEqual([]);
  });

  test("lines that are not done are rejected", async () => {
    await open("commit", { diff: auth });
    const outcome = await returnLines("src/auth.ts", "additions", 11, 11);
    expect(outcome.status).toBe("rejected");
  });

  test("returning lines from the diff goes through the page's handler", async () => {
    await open("commit", { diff: auth });
    await sort("src/auth.ts", "additions", 11, 12, "done");
    const current = await screen();
    const file = diffOf(current, current.review.tree[0])!;
    const ranges = rangesFromSelection(file, { side: "additions", start: 11, end: 12 });
    const returned = await dispatch(
      app,
      current.state,
      UnsortLines.create({ reviewId, snapshotId: current.snapshotId, ranges }),
    );
    expect(returned.main).toMatchObject({ sorting: false });
    expect(doneLines(await screen())).toEqual([]);
  });
});
