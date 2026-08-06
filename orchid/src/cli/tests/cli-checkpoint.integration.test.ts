// Code checkpoints end to end: `orchid claim` and `orchid success` run as spawned
// processes in scripted git repositories, against a live `orchid start`. What is
// under test is what git said and what the log ended up holding, so nothing here
// reaches into the collection code.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { startStubServer, type StubServer } from "../../../test/helpers/stub-server.js";
import {
  killSpawned,
  runCli,
  seedPendingTask,
  startServer,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_checkpoint_test");

const run = promisify(execFile);

// `.changes/` is resolved against the orchid project root, which for a spawned
// `orchid start` is the fixture project's directory.
const changesDir = fileURLToPath(
  new URL("../../../test/fixtures/cli-project/.changes", import.meta.url),
);

let pool!: Pool;
let repo!: string;
// A directory in no git repository, for the default that has nothing to collect.
let neutralDir!: string;
let server: StartedCli | undefined;

interface CheckpointPayload {
  taskId: string;
  phase: "claim" | "success" | "fail";
  baseSha: string;
  commits?: { sha: string; message: string; files: string[] }[];
  files: { path: string; status: string; before?: string; after?: string }[];
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, encoding: "utf8" });
  return stdout.trim();
}

async function write(cwd: string, path: string, contents: string): Promise<void> {
  await mkdir(join(cwd, path, ".."), { recursive: true });
  await writeFile(join(cwd, path), contents);
}

// A repository with one commit, which is the base every checkpoint here is
// against. No remote: the git context a claim infers is no part of this suite.
async function initRepo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "orchid-repo-"));
  await git(dir, ["init", "-q", "--initial-branch", "main"]);
  await git(dir, ["config", "user.email", "test@orchid.test"]);
  await git(dir, ["config", "user.name", "Orchid Test"]);
  for (const [path, contents] of Object.entries(files)) await write(dir, path, contents);
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-qm", "base"]);
  return dir;
}

// A task is seeded before the server boots, since the fold at boot is what makes
// it pending to a process the test then spawns commands against.
async function seedChore(): Promise<string> {
  return await seedPendingTask(pool, "chore", { prompt: "Do the chore." });
}

async function startWithServer(): Promise<void> {
  server = await startServer({ DATABASE_URL: testUrl, ORCHID_PORT: "0" });
}

async function orchid(args: string[], cwd = repo, url = `http://localhost:${server!.port}`) {
  return await runCli(args, { cwd, env: { ORCHID_URL: url } });
}

// A command expected to succeed, failing with what it printed if it did not.
async function ok(args: string[], cwd = repo): Promise<string> {
  const done = await orchid(args, cwd);
  if (done.code !== 0) {
    throw new Error(`orchid ${args.join(" ")} exited ${done.code}:\n${done.output}`);
  }
  return done.output;
}

async function checkpoints(): Promise<CheckpointPayload[]> {
  const { rows } = await pool.query<{ payload: CheckpointPayload }>(
    `select payload from "public"."events"
      where type = 'orchid.CodeCheckpointed' order by global_position`,
  );
  return rows.map((row) => row.payload);
}

function fileOf(payload: CheckpointPayload, path: string) {
  const found = payload.files.find((file) => file.path === path);
  if (found === undefined) throw new Error(`No ${path} in ${JSON.stringify(payload.files)}`);
  return found;
}

// The stored contents a checkpoint's ref points at.
async function served(ref: string | undefined): Promise<string> {
  const response = await fetch(`http://localhost:${server!.port}${ref}`);
  expect(response.status).toBe(200);
  return await response.text();
}

const CHORE_DATA = '{"summary": "done"}';

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "orchid-neutral-"));
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
  await rm(changesDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
  repo = await initRepo({
    "README.md": "# base\n",
    "src/a.ts": "export const a = 1;\n",
    "src/c.ts": "c1\n",
    "src/gone.ts": "gone\n",
    // A path git would C-quote in its plain output, which no checkpoint may carry.
    "src/résumé.md": "r1\n",
  });
});

afterEach(async () => {
  server = undefined;
  killSpawned();
  await pool.query(`drop table if exists "public"."events"`);
  await rm(repo, { recursive: true, force: true });
});

describe("integration: orchid claim --code-checkpoint", () => {
  test("records the base commit and every file already changed against it", async () => {
    // One of each way a file can be dirty when a session starts.
    await write(repo, "README.md", "# staged\n");
    await git(repo, ["add", "README.md"]);
    await write(repo, "src/a.ts", "export const a = 2;\n");
    await write(repo, "notes.md", "notes\n");

    const taskId = await seedChore();
    const head = await git(repo, ["rev-parse", "HEAD"]);
    await startWithServer();

    expect(await ok(["claim", taskId])).not.toContain("skipped");

    const [claim, ...rest] = await checkpoints();
    expect(rest).toEqual([]);
    expect(claim.phase).toBe("claim");
    expect(claim.taskId).toBe(taskId);
    expect(claim.baseSha).toBe(head);
    expect(claim.files.map((file) => file.path)).toEqual(["README.md", "notes.md", "src/a.ts"]);
    // Untracked at claim is a file the base commit does not have.
    expect(fileOf(claim, "notes.md").status).toBe("added");
    expect(fileOf(claim, "README.md").status).toBe("modified");

    // The `before` side of a claim is what the worker found, staged or not.
    expect(await served(fileOf(claim, "README.md").before)).toBe("# staged\n");
    expect(await served(fileOf(claim, "src/a.ts").before)).toBe("export const a = 2;\n");
    expect(await served(fileOf(claim, "notes.md").before)).toBe("notes\n");
  });

  // An upload names a file in a part header, which is no place for a quote or a
  // newline: fetch escapes them and the name stops being the path. Such a file can
  // only be left out, and leaving contents out quietly is what a checkpoint must
  // never do.
  test("says so out loud when a path cannot be named in an upload", async () => {
    await write(repo, 'we"ird.ts', "quoted\n");
    await write(repo, "src/a.ts", "export const a = 2;\n");
    const taskId = await seedChore();
    await startWithServer();

    const claimed = await ok(["claim", taskId]);
    expect(claimed).toContain('code checkpoint omits "we\\"ird.ts"');

    const [claim] = await checkpoints();
    expect(claim.files.map((file) => file.path)).toEqual(["src/a.ts"]);
  });

  /**
   * A symlink is a path git lists like any other, and following it would upload the
   * contents of a file the checkout does not contain — served afterwards, without
   * auth, under `/changes/`. What is recorded is the link text, which is also what
   * git stores, so both sides of a pair say the same kind of thing.
   */
  test("records a symlink's target path, never the file it points at", async () => {
    const secretDir = await mkdtemp(join(tmpdir(), "orchid-secret-"));
    const secret = join(secretDir, "id_rsa");
    await writeFile(secret, "PRIVATE KEY\n");
    await symlink(secret, join(repo, "leak"));
    await symlink("src/a.ts", join(repo, "inside"));

    const taskId = await seedChore();
    await startWithServer();
    try {
      expect(await ok(["claim", taskId])).not.toContain("skipped");

      const [claim] = await checkpoints();
      expect(claim.files.map((file) => file.path)).toEqual(["inside", "leak"]);
      expect(fileOf(claim, "leak").status).toBe("added");
      expect(await served(fileOf(claim, "leak").before)).toBe(secret);
      expect(await served(fileOf(claim, "inside").before)).toBe("src/a.ts");
    } finally {
      await rm(secretDir, { recursive: true, force: true });
    }
  });

  // Following the link would have made this one `deleted` while the link is right
  // there, and read its way to an ENOENT on the contents.
  test("records a dangling symlink as the link it is", async () => {
    await symlink("nowhere.txt", join(repo, "dangling"));

    const taskId = await seedChore();
    await startWithServer();

    expect(await ok(["claim", taskId])).not.toContain("skipped");

    const [claim] = await checkpoints();
    expect(fileOf(claim, "dangling").status).toBe("added");
    expect(await served(fileOf(claim, "dangling").before)).toBe("nowhere.txt");
  });

  // The server refuses a backslash mid-upload, which would cost every other file
  // in the same request rather than just this one.
  test("leaves out a path with a backslash, keeping the rest of the checkpoint", async () => {
    await write(repo, "back\\slash.ts", "backslash\n");
    await write(repo, "src/a.ts", "export const a = 2;\n");
    const taskId = await seedChore();
    await startWithServer();

    const claimed = await ok(["claim", taskId]);
    expect(claimed).toContain("code checkpoint omits");

    const [claim] = await checkpoints();
    expect(claim.files.map((file) => file.path)).toEqual(["src/a.ts"]);
    expect(await served(fileOf(claim, "src/a.ts").before)).toBe("export const a = 2;\n");
  });

  test("collects nothing when asked not to, and nothing outside a repository", async () => {
    const inRepo = await seedChore();
    const outside = await seedChore();
    await startWithServer();

    await ok(["claim", inRepo, "--code-checkpoint=false"]);
    const claimed = await ok(["claim", outside], neutralDir);
    expect(claimed).toContain(`claimed ${outside}`);

    expect(await checkpoints()).toEqual([]);
  });

  // Asking for a checkpoint where there is no repository is a mistake, not a
  // no-op — and it is caught before a task is claimed by a command that fails.
  test("refuses an explicit --code-checkpoint outside a repository", async () => {
    const taskId = await seedChore();
    await startWithServer();

    const claimed = await orchid(["claim", taskId, "--code-checkpoint"], neutralDir);

    expect(claimed.code).toBe(1);
    expect(claimed.output).toContain("--code-checkpoint needs a git repository");
    expect(claimed.output).not.toContain("claimed");
    expect(await checkpoints()).toEqual([]);
  });
});

describe("integration: orchid success/fail --code-checkpoint", () => {
  test("records the commits and a complete before/after pair per changed file", async () => {
    await write(repo, "src/a.ts", "export const a = 2;\n");
    await write(repo, "notes.md", "notes\n");
    const taskId = await seedChore();
    const base = await git(repo, ["rev-parse", "HEAD"]);
    await startWithServer();
    await ok(["claim", taskId]);

    // The work: two commits, then changes left uncommitted.
    await write(repo, "README.md", "# committed\n");
    await write(repo, "src/c.ts", "c2\n");
    await write(repo, "src/résumé.md", "r2\n");
    await git(repo, ["add", "README.md", "src/c.ts", "src/résumé.md"]);
    await git(repo, ["commit", "-qm", "first"]);
    await write(repo, "src/b.ts", "export const b = 2;\n");
    await rm(join(repo, "src/gone.ts"));
    // What a session actually runs, and what the claim's own bookkeeping in the
    // repository must survive without being committed as the task's work.
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "-qm", "second"]);
    await write(repo, "src/a.ts", "export const a = 3;\n");
    await write(repo, "extra.md", "extra\n");

    await ok(["success", "--task", taskId, "--data", CHORE_DATA]);

    const [, after, ...rest] = await checkpoints();
    expect(rest).toEqual([]);
    expect(after.phase).toBe("success");
    expect(after.baseSha).toBe(base);
    expect(after.commits?.map((commit) => commit.message)).toEqual(["first", "second"]);
    expect(after.commits?.[0].files).toEqual(["README.md", "src/c.ts", "src/résumé.md"]);
    expect(after.commits?.[1].files).toEqual([
      "notes.md",
      "src/a.ts",
      "src/b.ts",
      "src/gone.ts",
    ]);
    expect(after.commits?.[1].sha).toBe(await git(repo, ["rev-parse", "HEAD"]));

    // Everything changed against the base and nothing else — the record of the
    // claim also lives in the repository, and is no change of the task's.
    expect(after.files.map((file) => file.path)).toEqual([
      "README.md",
      "extra.md",
      "notes.md",
      "src/a.ts",
      "src/b.ts",
      "src/c.ts",
      "src/gone.ts",
      "src/résumé.md",
    ]);

    // A file first touched by the commits carries the version the base had.
    expect(fileOf(after, "src/c.ts").status).toBe("modified");
    expect(await served(fileOf(after, "src/c.ts").before)).toBe("c1\n");
    expect(await served(fileOf(after, "src/c.ts").after)).toBe("c2\n");
    // …whatever its name is spelled with.
    expect(await served(fileOf(after, "src/résumé.md").before)).toBe("r1\n");
    expect(await served(fileOf(after, "src/résumé.md").after)).toBe("r2\n");
    // A file already changed at claim has its `before` in the claim checkpoint, so
    // this one carries only what it ended as.
    expect(fileOf(after, "src/a.ts").before).toBeUndefined();
    expect(await served(fileOf(after, "src/a.ts").after)).toBe("export const a = 3;\n");
    expect(fileOf(after, "src/b.ts").status).toBe("added");
    expect(await served(fileOf(after, "src/b.ts").after)).toBe("export const b = 2;\n");
    // A deleted file is marked by its status and has no `after` contents.
    expect(fileOf(after, "src/gone.ts").status).toBe("deleted");
    expect(fileOf(after, "src/gone.ts").after).toBeUndefined();
    expect(await served(fileOf(after, "src/gone.ts").before)).toBe("gone\n");
  });

  /**
   * The `baseSha` is stashed in the worked repository, but a session may not be
   * completing in the checkout it claimed in — so the claim-phase checkpoint the
   * server holds is the other place to read it from.
   */
  test("recovers the base commit from the server when the local record is gone", async () => {
    const taskId = await seedChore();
    const base = await git(repo, ["rev-parse", "HEAD"]);
    await startWithServer();
    await ok(["claim", taskId]);
    await rm(join(repo, ".orchid"), { recursive: true });

    await write(repo, "src/c.ts", "c2\n");
    await ok(["success", "--task", taskId, "--data", CHORE_DATA]);

    const [, after] = await checkpoints();
    expect(after.baseSha).toBe(base);
    expect(await served(fileOf(after, "src/c.ts").before)).toBe("c1\n");
    expect(await served(fileOf(after, "src/c.ts").after)).toBe("c2\n");
  });

  // A task that could not be done changed the tree all the same, and that is often
  // the more interesting diff.
  test("records a fail the same way, under its own phase", async () => {
    const taskId = await seedChore();
    await startWithServer();
    await ok(["claim", taskId]);

    await write(repo, "src/c.ts", "c2\n");
    await ok(["fail", "--task", taskId, "--data", '{"reason": "no"}']);

    const [, after] = await checkpoints();
    expect(after.phase).toBe("fail");
    expect(fileOf(after, "src/c.ts").after).toBe(`/changes/${taskId}/fail/after/src/c.ts`);
    expect(await served(fileOf(after, "src/c.ts").after)).toBe("c2\n");
  });

  test("checkpoints nothing for a task claimed without one", async () => {
    const taskId = await seedChore();
    await startWithServer();
    await ok(["claim", taskId, "--code-checkpoint=false"]);

    await write(repo, "src/c.ts", "c2\n");
    await ok(["success", "--task", taskId, "--data", CHORE_DATA]);

    expect(await checkpoints()).toEqual([]);
  });
});

describe("integration: a checkpoint that cannot be uploaded", () => {
  let stub!: StubServer;

  beforeEach(async () => {
    stub = await startStubServer();
  });

  afterEach(async () => {
    await stub.close();
  });

  // The claim happened; the record of it did not. Only one of those is the
  // command's job.
  test("warns and leaves the command's own outcome alone", async () => {
    stub.reply(
      { status: 200, body: { taskId: "t-1", taskType: "chore", input: { prompt: "Chore." } } },
      { status: 500, body: { error: { code: "internal", message: "boom" } } },
    );

    const claimed = await orchid(["claim", "t-1"], repo, stub.url);

    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain("claimed t-1");
    expect(claimed.output).toContain("code checkpoint skipped");
    expect(stub.requests).toEqual(["POST /api/tasks/claim", "POST /api/tasks/t-1/checkpoint"]);
  });
});
