// The selection-side CLI end to end: `stelis tasks`, `stelis claim` and
// `stelis answer` as spawned processes against a live `stelis start`, because
// argument parsing, git inference and exit codes are the thing under test.

import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  killSpawned,
  runCli,
  seedPendingTask,
  startServer,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const run = promisify(execFile);

const { name: testDb, url: testUrl } = testDatabase("cli_tasks_test");

let pool!: Pool;
// A directory in no git repository, so a command run here infers nothing. The
// default for every test that is not about git context.
let neutralDir!: string;
// A checkout with an `origin` remote and a branch, for the inference tests.
let repoDir!: string;
// The same, but on a detached HEAD: a checkout that is on no branch.
let detachedDir!: string;
// A checkout with no `origin`, which names no repository.
let remotelessDir!: string;

const REMOTE = "git@github.com:acme/web.git";
const BRANCH = "feature-x";

let server: StartedCli | undefined;

// A command the way a session runs it: pointed at this test's server, so no
// project config has to be within reach.
async function stelis(args: string[], cwd = neutralDir) {
  return await runCli(args, { cwd, env: { STELIS_URL: `http://localhost:${server!.port}` } });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ DATABASE_URL: testUrl, STELIS_PORT: "0" });
  return server;
}

async function api(path: string, body?: unknown): Promise<Response> {
  return await fetch(`http://localhost:${server!.port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// Dispatches a real ask against a pending task, the way `stelis_ask` does.
async function askAgainst(
  parentTaskId: string,
  questions: Record<string, string>,
): Promise<string> {
  const response = await api(`/api/tasks/${parentTaskId}/ask`, { questions });
  expect(response.status).toBe(202);
  return ((await response.json()) as { askId: string }).askId;
}

async function eventCount(): Promise<number> {
  const { rows } = await pool.query(`select count(*) from "public"."events"`);
  return Number(rows[0].count);
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });

  neutralDir = await mkdtemp(join(tmpdir(), "stelis-neutral-"));
  repoDir = await fixtureRepo("stelis-repo-");
  detachedDir = await fixtureRepo("stelis-detached-");
  await run("git", ["checkout", "--detach"], { cwd: detachedDir });
  remotelessDir = await fixtureRepo("stelis-remoteless-");
  await run("git", ["remote", "remove", "origin"], { cwd: remotelessDir });
});

// A checkout to infer from: an `origin` remote and a branch. The commit is what
// `rev-parse` needs before it will name that branch.
async function fixtureRepo(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await run("git", ["init", "--initial-branch", BRANCH], { cwd: dir });
  await run("git", ["remote", "add", "origin", REMOTE], { cwd: dir });
  await run(
    "git",
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=test",
      "commit",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: dir },
  );
  return dir;
}

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
});

afterEach(async () => {
  server = undefined;
  killSpawned();
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

describe("integration: stelis tasks", () => {
  test("lists every task, and narrows on --type and input fields", async () => {
    const rebaseId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    const choreId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    const all = await stelis(["tasks"]);
    expect(all.code).toBe(0);
    expect(all.output).toContain("TASK");
    expect(all.output).toMatch(
      new RegExp(`${rebaseId}\\s+rebase\\s+pending\\s+\\{ repo: "web", branch: "main" \\}`),
    );
    expect(all.output).toContain(choreId);
    expect(all.output).toContain(`→ stelis claim ${rebaseId}`);

    const byType = await stelis(["tasks", "--type", "chore"]);
    expect(byType.output).toContain(choreId);
    expect(byType.output).not.toContain(rebaseId);

    // An explicit field filter is strict, so the task that declares no `repo`
    // drops out.
    const byField = await stelis(["tasks", "--repo", "web"]);
    expect(byField.output).toContain(rebaseId);
    expect(byField.output).not.toContain(choreId);

    const noMatch = await stelis(["tasks", "--repo", "nothing"]);
    expect(noMatch.code).toBe(0);
    expect(noMatch.output).toContain("no tasks match");
  });

  test("keeps listing a task once it is no longer pending, without the hint", async () => {
    const taskId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    expect((await api("/api/tasks/claim", { taskId })).status).toBe(200);

    const listed = await stelis(["tasks"]);

    expect(listed.output).toMatch(new RegExp(`${taskId}\\s+rebase\\s+running`));
    // The task is somebody's already, so nothing here invites a second worker.
    expect(listed.output).not.toContain("→ stelis");
  });

  // A field the endpoint reads as one of its own query parameters cannot travel
  // beside it, and sending it anyway would widen the list rather than narrow it.
  test("refuses a field filter it cannot put in a query string", async () => {
    await startWithServer();

    const collision = await stelis(["tasks", "--strict", "yes"]);

    expect(collision.code).not.toBe(0);
    expect(collision.output).toContain(`cannot filter on a field named "strict"`);
  });

  test("lists a pending ask with its parent and its questions", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, { keep: "keep both sides of the conflict?" });

    const listed = await stelis(["tasks", "--type", "stelis.ask"]);

    expect(listed.code).toBe(0);
    expect(listed.output).toContain(askId);
    expect(listed.output).toContain(`parentTaskId: "${parentId}"`);
    expect(listed.output).toContain("questions: { keep:");
    // An ask is answered, not worked by an agent.
    expect(listed.output).toContain(`→ stelis answer ${askId}`);
  });

  // A field name is the project's own, so it can carry the delimiter the strict
  // set would be joined on. Splitting it would drop the field to a lenient filter
  // and widen the list instead of narrowing it.
  test("filters strictly on a field whose name contains a comma", async () => {
    const commaId = await seedPendingTask(pool, "rebase", { "a,b": "x" });
    const otherId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    const listed = await stelis(["tasks", "--a,b", "x"]);

    expect(listed.code).toBe(0);
    expect(listed.output).toContain(commaId);
    expect(listed.output).not.toContain(otherId);
  });

  // A name commander answers for itself would exit 0 having listed nothing.
  test("filters on a field named like one of the CLI's own flags", async () => {
    const versionId = await seedPendingTask(pool, "rebase", { version: "3" });
    const otherId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    const listed = await stelis(["tasks", "--version", "3"]);

    expect(listed.code).toBe(0);
    expect(listed.output).toContain(versionId);
    expect(listed.output).not.toContain(otherId);
  });

  // `tasks` answers what was asked, so a checkout must not quietly narrow a list
  // the way it narrows a claim.
  test("applies no git inference, unlike claim", async () => {
    const otherRepoId = await seedPendingTask(pool, "rebase", {
      owner: "acme",
      repo: "other",
      branch: "some-other-branch",
    });
    await startWithServer();

    const listed = await stelis(["tasks"], repoDir);

    expect(listed.code).toBe(0);
    expect(listed.output).toContain(otherRepoId);
  });

  test("reports a task id given as an argument as the mistake it is", async () => {
    await startWithServer();

    const listed = await stelis(["tasks", "some-task-id"]);

    expect(listed.code).not.toBe(0);
    expect(listed.output).toContain("takes no arguments");
  });
});

describe("integration: stelis claim", () => {
  test("claims the oldest pending task and prints its prompt", async () => {
    const firstId = await seedPendingTask(pool, "rebase", {
      repo: "web",
      branch: "main",
      prompt: "Rebase web onto main.",
    });
    const secondId = await seedPendingTask(pool, "chore", {
      prompt: "Tidy the changelog.",
      context: "The 0.3 entries are duplicated.",
    });
    await startWithServer();

    const first = await stelis(["claim"]);
    expect(first.code).toBe(0);
    expect(first.output).toContain(`claimed ${firstId}  rebase`);
    expect(first.output).toContain("Rebase web onto main.");

    // Claimed means claimed: the next call takes the next task, not this one.
    const second = await stelis(["claim"]);
    expect(second.code).toBe(0);
    expect(second.output).toContain(`claimed ${secondId}  chore`);
    // Both halves of what the task says to do, in the order a session reads them.
    expect(second.output).toContain("Tidy the changelog.\n\nThe 0.3 entries are duplicated.");

    // The exit code a polling worker loop reads as "nothing to do yet", which has
    // to differ from an ordinary failure.
    const third = await stelis(["claim"]);
    expect(third.code).toBe(2);
    expect(third.output).toContain("no pending task");
  });

  test("prints the task definition's own prompt", async () => {
    const taskId = await seedPendingTask(pool, "groom", { repo: "web" });
    await startWithServer();

    const claimed = await stelis(["claim"]);

    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain(`claimed ${taskId}  groom`);
    expect(claimed.output).toContain("Groom web the way this project grooms.");
    expect(claimed.output).toContain(`Use MCP with taskId ${taskId}`);
    expect(claimed.output).toContain("stelis_success");
    // Only what the prompt said: nothing appends the input the task did not read.
    expect(claimed.output).not.toContain(`"repo": "web"`);
  });

  test("the prompt endpoint shows what a claim of the same task would carry", async () => {
    const taskId = await seedPendingTask(pool, "groom", { repo: "web" });
    await startWithServer();

    const shown = (await (await api(`/api/tasks/${taskId}/prompt`)).json()) as { prompt: string };
    const claimed = await stelis(["claim", taskId]);

    expect(shown.prompt).toContain("Groom web the way this project grooms.");
    expect(claimed.output).toContain(shown.prompt);

    const unknown = await api(`/api/tasks/${taskId}-nope/prompt`);
    expect(unknown.status).toBe(404);
  });

  test("claims a task named by id, and refuses one that is not pending", async () => {
    const oldestId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    const namedId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    const claimed = await stelis(["claim", namedId]);
    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain(`claimed ${namedId}`);
    expect(claimed.output).not.toContain(oldestId);

    // A named task that cannot be had is a plain failure, not the "nothing to do"
    // a loop polls through.
    const again = await stelis(["claim", namedId]);
    expect(again.code).toBe(1);
    expect(again.output).toContain("not available to claim");
  });

  test("skips a pending ask that is the oldest task and takes the next agent task", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    // Seeded rather than dispatched over HTTP so it is older than the task the
    // claim must find: a worker loop polling for work must not answer its own
    // questions.
    const askId = await seedPendingTask(pool, "stelis.ask", {
      parentTaskId: parentId,
      questions: { keep: "keep both sides?" },
    });
    const nextId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();
    // Leaves the ask as the oldest pending task, the position a bare claim has to
    // look past.
    expect((await stelis(["claim", parentId])).code).toBe(0);

    const claimed = await stelis(["claim"]);

    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain(`claimed ${nextId}  chore`);
    // Naming the type is the only way to reach one.
    const named = await stelis(["claim", "--type", "stelis.ask"]);
    expect(named.code).toBe(0);
    expect(named.output).toContain(`claimed ${askId}  stelis.ask`);
    expect(named.output).toContain(`Task ${parentId} is waiting on answers`);
    expect(named.output).toContain("keep: keep both sides?");
  });

  test("filters by the checkout's owner, repo and branch", async () => {
    const otherId = await seedPendingTask(pool, "rebase", {
      owner: "acme",
      repo: "other",
      branch: BRANCH,
    });
    const matchId = await seedPendingTask(pool, "rebase", {
      owner: "acme",
      repo: "web",
      branch: BRANCH,
    });
    const choreId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    // The oldest task declares another repository, so inference passes over it.
    const inferred = await stelis(["claim"], repoDir);
    expect(inferred.code).toBe(0);
    expect(inferred.output).toContain(`claimed ${matchId}  rebase`);

    // Inference is lenient: a task type with no repository fields still matches.
    const withoutFields = await stelis(["claim"], repoDir);
    expect(withoutFields.code).toBe(0);
    expect(withoutFields.output).toContain(`claimed ${choreId}  chore`);

    // …and the opt-out reaches what inference was excluding.
    const optedOut = await stelis(["claim", "--no-git-context"], repoDir);
    expect(optedOut.code).toBe(0);
    expect(optedOut.output).toContain(`claimed ${otherId}  rebase`);
  });

  test("infers no branch on a detached HEAD, where there is none", async () => {
    const taskId = await seedPendingTask(pool, "rebase", {
      owner: "acme",
      repo: "web",
      branch: "some-other-branch",
    });
    await startWithServer();

    // On a branch, the task belongs to another one and is passed over.
    expect((await stelis(["claim"], repoDir)).code).toBe(2);

    // Detached, the repository is still inferred but no branch is, so the task is
    // claimable rather than filtered out by a branch literally named "HEAD".
    const detached = await stelis(["claim"], detachedDir);
    expect(detached.code).toBe(0);
    expect(detached.output).toContain(`claimed ${taskId}  rebase`);
  });

  // Nothing names the repository here, so only the branch narrows the claim.
  test("infers the branch alone in a checkout with no origin", async () => {
    const otherRepoId = await seedPendingTask(pool, "rebase", { repo: "other", branch: BRANCH });
    const otherBranchId = await seedPendingTask(pool, "rebase", {
      repo: "other",
      branch: "some-other-branch",
    });
    await startWithServer();

    const claimed = await stelis(["claim"], remotelessDir);
    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain(`claimed ${otherRepoId}  rebase`);

    // The task on another branch is all that is left, and the branch excludes it.
    expect((await stelis(["claim"], remotelessDir)).code).toBe(2);
    expect((await stelis(["claim", "--no-git-context"], remotelessDir)).output).toContain(
      `claimed ${otherBranchId}`,
    );
  });

  test("an explicit field filter is strict where inference is lenient", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    const webId = await seedPendingTask(pool, "rebase", { repo: "web", branch: BRANCH });
    await startWithServer();

    // Inference would have taken the task that declares no `repo` at all; the
    // flag says the field must be there and must match.
    const strict = await stelis(["claim", "--repo", "web"], repoDir);
    expect(strict.code).toBe(0);
    expect(strict.output).toContain(`claimed ${webId}  rebase`);
    expect(strict.output).not.toContain(taskId);
  });

  test("refuses a flag that conflicts with the checkout", async () => {
    const taskId = await seedPendingTask(pool, "rebase", { repo: "other", branch: BRANCH });
    await startWithServer();

    const conflict = await stelis(["claim", "--repo", "other"], repoDir);

    expect(conflict.code).not.toBe(0);
    // Both values, so the mistake is visible whichever one it is.
    expect(conflict.output).toContain(`--repo "other"`);
    expect(conflict.output).toContain(`"web"`);
    expect(conflict.output).toContain("--no-git-context");

    // Nothing was claimed, so the opt-out still finds the task.
    const optedOut = await stelis(["claim", "--repo", "other", "--no-git-context"], repoDir);
    expect(optedOut.output).toContain(`claimed ${taskId}`);
  });
});

describe("integration: stelis answer", () => {
  test("answers an MCP Ask and releases the session waiting on it", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const client = new Client(
      { name: "operator-answer-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://localhost:${server!.port}/mcp`)),
      );
      const asked = await client.callTool({
        name: "stelis_ask",
        arguments: { taskId: parentId, questions: { keep: "keep both sides of the conflict?" } },
      });
      expect(asked.isError).not.toBe(true);
      const { askId } = asked.structuredContent as { askId: string };
      const waiting = client.callTool({ name: "stelis_wait", arguments: { taskId: askId } });

      const answered = await stelis(["answer", askId, "--keep", "yes, keep both"]);
      expect(answered.code).toBe(0);
      expect(answered.output).toContain(`answered ${askId}`);
      expect((await waiting).structuredContent).toMatchObject({
        status: "succeeded",
        data: { answers: { keep: "yes, keep both" } },
      });
    } finally {
      await client.close();
    }
  });

  test("refuses a key the ask did not ask, and appends nothing", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, {
      keep: "keep both sides of the conflict?",
      style: "tabs or spaces?",
    });
    const before = await eventCount();

    const typo = await stelis(["answer", askId, "--kepe", "yes", "--style", "tabs"]);

    expect(typo.code).not.toBe(0);
    expect(typo.output).toContain("--kepe");
    // The keys actually asked, so the caller can see the typo.
    expect(typo.output).toContain("--keep");
    expect(typo.output).toContain("tabs or spaces?");
    expect(await eventCount()).toBe(before);
  });

  test("refuses to leave a question unanswered", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, { keep: "keep both?", style: "tabs or spaces?" });
    const before = await eventCount();

    const partial = await stelis(["answer", askId, "--keep", "yes"]);

    expect(partial.code).not.toBe(0);
    expect(partial.output).toContain("--style");
    expect(await eventCount()).toBe(before);
  });

  test("reports an ask that is already answered, and one that does not exist", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, { keep: "keep both?" });

    expect((await stelis(["answer", askId, "--keep", "yes"])).code).toBe(0);

    const again = await stelis(["answer", askId, "--keep", "yes"]);
    expect(again.code).not.toBe(0);
    expect(again.output).toContain("already been answered");

    const missing = await stelis(["answer", parentId, "--keep", "yes"]);
    expect(missing.code).not.toBe(0);
    expect(missing.output).toContain(`No ask "${parentId}"`);
  });

  // A question key this command cannot spell as a flag, because its own parsing
  // takes that name first. Saying so beats a flag that looks accepted and isn't.
  test("says when a question key cannot be spelled as a flag", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    const askId = await seedPendingTask(pool, "stelis.ask", {
      parentTaskId: parentId,
      questions: { server: "which server?" },
    });
    await startWithServer();

    const unspellable = await stelis(["answer", askId, "--server-name", "web"]);

    expect(unspellable.code).not.toBe(0);
    expect(unspellable.output).toContain("--server");
    expect(unspellable.output).toContain(`/api/tasks/${askId}/success`);
  });

  // A key commander would have answered for itself: it printed a version or a
  // usage message and exited 0, leaving the question unanswered and the caller
  // told nothing.
  test("answers a question keyed like one of commander's own flags", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, { version: "which version?", help: "need help?" });

    const waiting = api(`/api/tasks/${askId}/wait`);
    const answered = await stelis(["answer", askId, "--version", "3", "--help", "no"]);

    expect(answered.code).toBe(0);
    expect(await (await waiting).json()).toMatchObject({
      data: { answers: { version: "3", help: "no" } },
    });
  });

  // Completing a task abandons the asks open against it, and telling the human
  // their answer arrived too late is not the same as telling them it was already
  // given.
  test("reports an ask the parent task outlived as closed, not answered", async () => {
    const parentId = await seedPendingTask(pool, "rebase", { repo: "web", branch: "main" });
    await startWithServer();
    const askId = await askAgainst(parentId, { keep: "keep both?" });
    expect((await api(`/api/tasks/${parentId}/success`, { data: { sha: "abc123" } })).status).toBe(
      200,
    );

    const late = await stelis(["answer", askId, "--keep", "yes"]);

    expect(late.code).not.toBe(0);
    expect(late.output).toContain("the task that asked it finished first");
  });
});
