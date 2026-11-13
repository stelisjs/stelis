import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { dispatch, state, steps } from "stelisjs/testing";
import { reviewsDir } from "../handlers/reviews.ts";
import { FindDefinitions, LoadDiff, OpenReview } from "../commands/commands.ts";
import { reviewProjection } from "../events/projection.ts";
import type { DefinitionTarget, Mode, Origin, Refs } from "../events/schema.ts";
import { stopLanguageServers } from "../handlers/language-server.ts";
import { collectDiff } from "../scripts/review-git.ts";

let origin: string;

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();

async function write(path: string, text: string) {
  await mkdir(dirname(join(origin, path)), { recursive: true });
  await writeFile(join(origin, path), text);
}

beforeEach(async () => {
  origin = await mkdtemp(join(tmpdir(), "reviewer-origin-"));
  git(origin, "init", "-q", "-b", "main");
  git(origin, "config", "user.email", "test@example.com");
  git(origin, "config", "user.name", "Test");
  await write("src/greet.ts", "export function greet(name: string) {\n  return name;\n}\n");
  await write(
    "src/main.ts",
    'import { greet } from "./greet";\ngreet("a");\nconst names: Array<string> = [];\n',
  );
  await write("notes.py", "def greet():\n    pass\n");
  git(origin, "add", ".");
  git(origin, "commit", "-q", "-m", "first");
  await write(
    "src/greet.ts",
    "function helper() {}\n\nexport function greet(name: string) {\n  return helper(), name;\n}\n",
  );
  git(origin, "commit", "-q", "-am", "second");
  await mkdir(join(reviewsDir, "me/app"), { recursive: true });
  git(reviewsDir, "clone", "-q", "--no-checkout", origin, "me/app/.repo");
});

afterEach(async () => {
  await stopLanguageServers();
  await rm(origin, { recursive: true, force: true });
  await rm(join(reviewsDir, "me"), { recursive: true, force: true });
});

const old: Origin = { part: "diff", side: "deletions" };
const current: Origin = { part: "diff", side: "additions" };

async function review(mode: Mode, refs: Refs) {
  steps(() => {
    const [review] = Object.values(state(reviewProjection).reviews);
    const out = join(reviewsDir, "me", "patches");
    return collectDiff({ repo: "me/app", dir: review!.dir, mode, out, ...refs });
  });
  const { reviewId } = await dispatch(OpenReview, { repo: "me/app", mode, refs });
  await dispatch(LoadDiff, { reviewId });
  const { dir, snapshot, loadError } = state(reviewProjection).reviews[reviewId]!;
  if (!snapshot) {
    throw new Error(loadError);
  }
  const find = (side: Origin, path: string, line: number, column: number) =>
    dispatch(FindDefinitions, {
      reviewId,
      snapshotId: snapshot.snapshotId,
      origin: side,
      path,
      line,
      column,
    });
  return { dir, find, reload: () => dispatch(LoadDiff, { reviewId }) };
}

const targets = (found: DefinitionTarget[]) =>
  found.map(({ path, line, column, origin }) => ({ at: `${path}:${line}:${column}`, origin }));

describe("review folders", { timeout: 60_000 }, () => {
  test("a commit review checks the commit out into its own folder", async () => {
    const first = git(origin, "rev-parse", "HEAD~1");
    const { dir } = await review("commit", { commit: first });

    expect(dir).toBe(join(reviewsDir, "me/app", `commit-${first}`));
    expect(git(dir, "rev-parse", "HEAD")).toBe(first);
    expect(await readFile(join(dir, "src/greet.ts"), "utf8")).not.toContain("helper");
  });

  test("reloading a range review moves its folder to the branch's new tip", async () => {
    git(origin, "switch", "-q", "-c", "feature");
    await write("src/extra.ts", "export const extra = 1;\n");
    git(origin, "add", ".");
    git(origin, "commit", "-q", "-m", "extra");
    const { dir, reload } = await review("range", { base: "main", head: "feature" });
    expect(dir).toBe(join(reviewsDir, "me/app", "main...feature"));
    expect(git(dir, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "feature"));

    await write("src/extra.ts", "export const extra = 2;\n");
    git(origin, "commit", "-q", "-am", "more");
    await reload();
    expect(git(dir, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "feature"));
  });
});

describe("finding definitions with the language server", { timeout: 60_000 }, () => {
  test("other files are read as they are in the reviewed commit", async () => {
    const first = git(origin, "rev-parse", "HEAD~1");
    const { find } = await review("commit", { commit: first });

    const found = await find(current, "src/main.ts", 2, 1);
    expect(targets(found.targets)).toEqual([{ at: "src/greet.ts:1:17", origin: "disk" }]);
    expect(found.files["src/greet.ts"]).not.toContain("helper");
  });

  test("each side of the diff is read as that side's text", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    expect(targets((await find(current, "src/greet.ts", 4, 10)).targets)).toEqual([
      { at: "src/greet.ts:1:10", origin: current },
    ]);
    expect(targets((await find(old, "src/greet.ts", 1, 17)).targets)).toEqual([
      { at: "src/greet.ts:1:17", origin: old },
    ]);
  });

  test("library declarations outside the folder are returned by absolute path", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    const { targets: found } = await find(current, "src/main.ts", 3, 15);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((target) => !target.inRepo && target.path.endsWith(".d.ts"))).toBe(true);
  });

  test("files no language server reads are refused", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    await expect(find(current, "notes.py", 1, 5)).rejects.toThrow(
      /No language server reads \.py files/,
    );
  });

  test("a path outside the folder is refused", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    await expect(find("disk", "../outside.ts", 1, 1)).rejects.toThrow(
      /not a path inside the repository/,
    );
  });
});
