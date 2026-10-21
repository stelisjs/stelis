import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { testApp, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import { reviewsDir } from "../handlers/reviews.ts";
import { FindDefinitions, LoadDiff, OpenReview } from "../commands/commands.ts";
import { reviewProjection } from "../events/projection.ts";
import type { DefinitionTarget, Mode, Origin, Refs } from "../events/schema.ts";
import { stopLanguageServers } from "../handlers/language-server.ts";
import { collectDiff } from "../scripts/review-git.ts";

await vi.hoisted(async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  process.env["REVIEWS_DIR"] = await mkdtemp(`${tmpdir()}/reviewer-reviews-`);
});

let origin: string;
let app: TestApp;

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
  await app?.stop();
  await stopLanguageServers();
  await rm(origin, { recursive: true, force: true });
  await rm(join(reviewsDir, "me"), { recursive: true, force: true });
});

const old: Origin = { part: "diff", side: "deletions" };
const current: Origin = { part: "diff", side: "additions" };

async function review(mode: Mode, refs: Refs) {
  app = await testApp(config, {
    steps: async () => {
      const [review] = Object.values((await app.fold(reviewProjection)).reviews);
      const out = join(reviewsDir, "me", "patches");
      return collectDiff({ repo: "me/app", dir: review!.dir, mode, out, ...refs });
    },
  });
  const opened = await app.send(OpenReview.create({ repo: "me/app", mode, refs }));
  const { reviewId } = opened.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  const { dir, snapshot, loadError } = (await app.fold(reviewProjection)).reviews[reviewId]!;
  if (!snapshot) throw new Error(loadError);
  const find = (side: Origin, path: string, line: number, column: number) =>
    app.send(
      FindDefinitions.create({
        reviewId,
        snapshotId: snapshot.snapshotId,
        origin: side,
        path,
        line,
        column,
      }),
    );
  return { dir, find, reload: () => app.send(LoadDiff.create({ reviewId })) };
}

const targets = (outcome: { result?: Record<string, unknown> }) =>
  (outcome.result!["targets"] as DefinitionTarget[]).map(({ path, line, column, origin }) => ({
    at: `${path}:${line}:${column}`,
    origin,
  }));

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

    const outcome = await find(current, "src/main.ts", 2, 1);
    expect(targets(outcome)).toEqual([{ at: "src/greet.ts:1:17", origin: "disk" }]);
    const files = outcome.result?.["files"] as Record<string, string>;
    expect(files["src/greet.ts"]).not.toContain("helper");
  });

  test("each side of the diff is read as that side's text", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    expect(targets(await find(current, "src/greet.ts", 4, 10))).toEqual([
      { at: "src/greet.ts:1:10", origin: current },
    ]);
    expect(targets(await find(old, "src/greet.ts", 1, 17))).toEqual([
      { at: "src/greet.ts:1:17", origin: old },
    ]);
  });

  test("library declarations outside the folder are returned by absolute path", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    const outcome = await find(current, "src/main.ts", 3, 15);
    const found = outcome.result?.["targets"] as DefinitionTarget[];
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((target) => !target.inRepo && target.path.endsWith(".d.ts"))).toBe(true);
  });

  test("files no language server reads are refused", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    const outcome = await find(current, "notes.py", 1, 5);
    expect(outcome.status).not.toBe("done");
    expect(outcome.reason).toMatch(/No language server reads \.py files/);
  });

  test("a path outside the folder is refused", async () => {
    const { find } = await review("commit", { commit: git(origin, "rev-parse", "HEAD") });

    const outcome = await find("disk", "../outside.ts", 1, 1);
    expect(outcome.status).not.toBe("done");
    expect(outcome.reason).toMatch(/not a path inside the repository/);
  });
});
