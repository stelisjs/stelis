// The `dev-workflow` template end to end: a labeled GitHub issue becomes an
// `IssueReady`, the pipelines dispatch rebase/lint/test in sequence as each
// outcome is reported through the real CLI, and the log ends in `ReadyForReview`.
//
// GitHub is a `gh` stub on PATH — the watcher shells out to the CLI when it is
// there, so a fake one is the whole fake. The project under test declares the
// template's own participants (see `test/fixtures/dev-workflow-project`).

import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import type { Envelope } from "../../event-store/event.js";
import type { TaskState } from "../../tasks/task-fold.js";
import {
  changedFiles,
  emptyIssues,
  foldIssues,
  openAsks,
  workOn,
} from "../../../../templates/dev-workflow/ui/issues/fold.ts";
import {
  killSpawned,
  runCli,
  spawnCli,
  startServer,
  testDatabase,
  waitForOutput,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const run = promisify(execFile);

const project = fileURLToPath(
  new URL("../../../test/fixtures/dev-workflow-project", import.meta.url),
);
const ghStub = fileURLToPath(new URL("../../../test/fixtures/gh-stub", import.meta.url));

const { name: testDb, url: testUrl } = testDatabase("dev_workflow_test");

// The issue the stub answers with, and the branch a session reports back for it.
const ISSUE = { number: 7, title: "Fix the flaky retry" };
const OWNER = "acme";
const REPO = "web";
const BRANCH = "feat-7";

let pool!: Pool;
// A directory in no git repository: a command run here infers nothing and takes
// no code checkpoints, which is every step but the one that is about them.
let neutralDir!: string;
let server: StartedCli | undefined;

async function startWithServer(): Promise<StartedCli> {
  server = await startServer(
    {
      DATABASE_URL: testUrl,
      ORCHID_PORT: "0",
      GITHUB_REPO: `${OWNER}/${REPO}`,
      GH_STUB_ISSUES: JSON.stringify([ISSUE]),
      PATH: `${ghStub}${delimiter}${process.env.PATH ?? ""}`,
    },
    project,
  );
  return server;
}

// A command the way a session runs it: pointed at this test's server.
async function orchid(args: string[], cwd = neutralDir) {
  return await runCli(args, { cwd, env: { ORCHID_URL: `http://localhost:${server!.port}` } });
}

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`http://localhost:${server!.port}${path}`);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const POLL_TIMEOUT_MS = 15_000;

// The id of the pending task of this type, once the dispatch has landed and been
// folded. Every step of the flow starts by waiting for one.
async function pendingTask(taskType: string): Promise<string> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { tasks } = await api<{ tasks: TaskState[] }>("/api/tasks");
    const pending = tasks.find((t) => t.taskType === taskType && t.status === "pending");
    if (pending !== undefined) return pending.taskId;
    await delay(50);
  }
  throw new Error(`Timed out waiting for a pending "${taskType}" task.`);
}

async function eventsOfType(type: string): Promise<Envelope[]> {
  const { events } = await api<{ events: Envelope[] }>(
    `/api/events?types=${encodeURIComponent(type)}`,
  );
  return events;
}

async function waitForEvent(type: string): Promise<Envelope> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const [first] = await eventsOfType(type);
    if (first !== undefined) return first;
    await delay(50);
  }
  throw new Error(`Timed out waiting for a "${type}" event.`);
}

// The whole log, folded through the issues UI's own reducer — the same projection
// the React app renders, so what the UI would show is asserted rather than assumed.
async function issuesUi() {
  const { events } = await api<{ events: Envelope[] }>("/api/events");
  return events.reduce(foldIssues, emptyIssues);
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "orchid-neutral-"));
});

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

// A checkout the lint step is worked in: the remote and branch the task's input
// names, so `orchid claim` infers its way to that task, and a dirty file so the
// code checkpoints have something to capture.
async function workedCheckout(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "orchid-worked-"));
  await run("git", ["init", "--initial-branch", BRANCH], { cwd: dir });
  await run("git", ["remote", "add", "origin", `git@github.com:${OWNER}/${REPO}.git`], {
    cwd: dir,
  });
  await run(
    "git",
    ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
    { cwd: dir },
  );
  await writeFile(join(dir, "retry.ts"), "export const attempts = 3;\n");
  return dir;
}

describe("integration: the dev-workflow template", () => {
  test("carries a labeled issue through to ReadyForReview", async () => {
    await startWithServer();

    // The watcher polled the stub on its first pass, and `implementIssue` turned
    // the issue into pending work.
    const ready = await waitForEvent("IssueReady");
    expect(ready.payload).toMatchObject({ owner: OWNER, repo: REPO, number: ISSUE.number });
    const implementId = await pendingTask("implementBranch");

    // The session reports the branch it worked on, which is what makes this
    // outcome the `finishBranch` trigger.
    const implemented = await orchid([
      "success",
      "--task",
      implementId,
      "--data",
      JSON.stringify({ branch: BRANCH }),
    ]);
    expect(implemented.code).toBe(0);
    expect((await waitForEvent("BranchImplemented")).payload).toMatchObject({ branch: BRANCH });

    // ── rebasing ──────────────────────────────────────────────────────────────
    const rebaseId = await pendingTask("rebase");

    // A question raised mid-task: the ask blocks the session, shows up as pending
    // work for a human, and the answer reaches the waiting call.
    const asking = spawnCli(
      ["ask", "--task", rebaseId, "--q", "keep=keep both sides of the conflict?"],
      { cwd: neutralDir, env: { ORCHID_URL: `http://localhost:${server!.port}` } },
    );
    const askId = (await waitForOutput(asking, /asked (\S+)/))[1]!;

    const waiting = await issuesUi();
    expect(openAsks(waiting, ready.id)).toEqual([
      { taskId: askId, questions: { keep: "keep both sides of the conflict?" } },
    ]);

    expect((await orchid(["answer", askId, "--keep", "yes, keep both"])).code).toBe(0);
    expect(await asking.exited).toBe(0);
    expect(asking.output()).toContain("keep: yes, keep both");
    // The question is off the board once answered.
    expect(openAsks(await issuesUi(), ready.id)).toEqual([]);

    const rebased = await orchid([
      "success",
      "--task",
      rebaseId,
      "--data",
      JSON.stringify({ summary: "rebased, one conflict resolved" }),
    ]);
    expect(rebased.code).toBe(0);
    expect((await waitForEvent("BranchRebased")).payload).toMatchObject({
      branch: BRANCH,
      summary: "rebased, one conflict resolved",
    });

    // ── linting ───────────────────────────────────────────────────────────────
    // Worked from a real checkout, so this step also proves the claim infers its
    // way to the task and the code checkpoints capture what changed.
    const lintId = await pendingTask("lint");
    const checkout = await workedCheckout();
    const claimed = await orchid(["claim"], checkout);
    expect(claimed.code).toBe(0);
    expect(claimed.output).toContain(`claimed ${lintId}  lint`);
    expect((await orchid(["success", "--task", lintId], checkout)).code).toBe(0);
    await waitForEvent("LintPassed");

    // ── testing ───────────────────────────────────────────────────────────────
    const testId = await pendingTask("test");
    expect((await orchid(["success", "--task", testId])).code).toBe(0);

    const reviewable = await waitForEvent("ReadyForReview");
    expect(reviewable.payload).toMatchObject({ owner: OWNER, repo: REPO, branch: BRANCH });
    // One story, from the issue the watcher found to the branch a human reviews.
    expect(reviewable.correlationId).toBe(ready.id);

    // What the issues UI shows, folded from that same log.
    const state = await issuesUi();
    expect(state.issues).toEqual([
      { id: ready.id, owner: OWNER, repo: REPO, number: ISSUE.number, title: ISSUE.title },
    ]);
    expect(state.outcomes.get(ready.id)?.type).toBe("ReadyForReview");
    expect(workOn(state, ready.id).map((task) => [task.taskType, task.status])).toEqual([
      ["implementBranch", "succeeded"],
      ["rebase", "succeeded"],
      ["lint", "succeeded"],
      ["test", "succeeded"],
    ]);
    // The file the lint session touched, with both refs a diff link needs.
    expect(changedFiles(state, lintId)).toEqual([
      { path: "retry.ts", before: expect.any(String), after: expect.any(String) },
    ]);
  });

  test("a failing stage ends the pipeline in PipelineFailed", async () => {
    await startWithServer();
    const ready = await waitForEvent("IssueReady");

    const implementId = await pendingTask("implementBranch");
    await orchid(["success", "--task", implementId, "--data", JSON.stringify({ branch: BRANCH })]);

    const rebaseId = await pendingTask("rebase");
    await orchid(["success", "--task", rebaseId]);

    const lintId = await pendingTask("lint");
    const failed = await orchid([
      "fail",
      "--task",
      lintId,
      "--data",
      JSON.stringify({ reason: "8 lint errors it could not fix" }),
    ]);
    expect(failed.code).toBe(0);

    expect((await waitForEvent("LintFailed")).payload).toMatchObject({
      reason: "8 lint errors it could not fix",
    });
    const stopped = await waitForEvent("PipelineFailed");
    expect(stopped.payload).toMatchObject({ branch: BRANCH, failedOn: "LintFailed" });
    expect(stopped.correlationId).toBe(ready.id);

    // Nothing was dispatched after the stage that lost.
    expect(await eventsOfType("TestsPassed")).toEqual([]);
    const state = await issuesUi();
    expect(state.outcomes.get(ready.id)?.type).toBe("PipelineFailed");
    expect(workOn(state, ready.id).map((task) => task.taskType)).toEqual([
      "implementBranch",
      "rebase",
      "lint",
    ]);
  });
});
