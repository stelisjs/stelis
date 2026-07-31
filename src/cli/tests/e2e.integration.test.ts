/**
 * The full path, end to end, against the package a user installs rather than the
 * source tree: pack, install, `orchid create --template dev-workflow`, and then
 * three chapters of one story driven entirely through that project's own binary.
 *
 * - the golden path, from a labeled issue to `ReadyForReview`;
 * - a restart in the middle of it, with a claimed task and an unanswered question;
 * - two workers reaching for the same task at once.
 *
 * GitHub is a `gh` stub on PATH — the watcher shells out to the CLI when it is
 * there, so a fake one is the whole fake. Everything else is real: Postgres, the
 * HTTP server, the spawned commands.
 */

import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import {
  killSpawned,
  runProcess,
  spawnProcess,
  testDatabase,
  waitForOutput,
  withAdmin,
  type CliRun,
  type SpawnedCli,
} from "../../../test/helpers/cli.js";
import { installOrchid, packOrchid, scaffoldProject } from "../../../test/helpers/packed.js";
import type { Envelope } from "../../event-store/event.js";
import type { PipelineInstance } from "../../pipelines/pipeline-router.js";
import type { TaskState } from "../../tasks/task-fold.js";

// A pack, two `pnpm install`s and a project boot per chapter. Minutes, not
// seconds, and all of it once.
const SETUP_TIMEOUT_MS = 300_000;
const CHAPTER_TIMEOUT_MS = 180_000;
const POLL_TIMEOUT_MS = 20_000;

const ghStub = fileURLToPath(new URL("../../../test/fixtures/gh-stub", import.meta.url));

const ISSUE = { number: 7, title: "Fix the flaky retry" };
const OWNER = "acme";
const REPO = "web";
const BRANCH = "feat-7";

const database = testDatabase("e2e");

let workspace: string;
let tarball: string;
let project: string;
let projectOrchid: string;
let pool: Pool;
// A directory in no git repository: a command run here infers no filters and
// takes no code checkpoints, which suits every step but the ones about them.
let neutralDir: string;
let serverUrl: string;

beforeAll(async () => {
  await withAdmin(`drop database if exists "${database.name}"`);
  await withAdmin(`create database "${database.name}"`);
  pool = new Pool({ connectionString: database.url });
  workspace = await mkdtemp(join(tmpdir(), "orchid-e2e-"));
  neutralDir = await mkdtemp(join(tmpdir(), "orchid-neutral-"));

  tarball = await packOrchid(workspace);
  const host = join(workspace, "host");
  const orchid = await installOrchid(host, tarball);
  project = await scaffoldProject({
    orchid,
    host,
    name: "workflow",
    template: "dev-workflow",
    tarball,
  });
  projectOrchid = join(project, "node_modules", ".bin", "orchid");
}, SETUP_TIMEOUT_MS);

afterEach(async () => {
  killSpawned();
  // Each chapter is the whole story from the top, so it starts from an empty log.
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${database.name}" with (force)`);
});

// The project's own `orchid start`, on whatever ports are free.
async function startServer(): Promise<SpawnedCli> {
  const server = spawnProcess(projectOrchid, ["start"], {
    cwd: project,
    env: {
      DATABASE_URL: database.url,
      GITHUB_REPO: `${OWNER}/${REPO}`,
      GH_STUB_ISSUES: JSON.stringify([ISSUE]),
      PATH: `${ghStub}${delimiter}${process.env.PATH ?? ""}`,
    },
  });
  const summary = await waitForOutput(server, /orchid server\s+(http:\/\/localhost:\d+)/);
  serverUrl = summary[1]!;
  return server;
}

// A command the way a session runs it: the installed binary, pointed at the
// server this chapter started.
function orchid(args: string[], cwd = neutralDir): Promise<CliRun> {
  return runProcess(projectOrchid, args, { cwd, env: { ORCHID_URL: serverUrl } });
}

function orchidBackground(args: string[], cwd = neutralDir): SpawnedCli {
  return spawnProcess(projectOrchid, args, { cwd, env: { ORCHID_URL: serverUrl } });
}

async function api<T>(path: string): Promise<T> {
  const response = await fetch(`${serverUrl}${path}`);
  expect(response.status, `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Polls until `read` answers with something, which is how every step of the flow
// starts: the fold that makes a dispatch visible is asynchronous.
async function until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = await read();
    if (found !== undefined) return found;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

async function tasks(): Promise<TaskState[]> {
  return (await api<{ tasks: TaskState[] }>("/api/tasks")).tasks;
}

async function taskOfType(taskType: string, status = "pending"): Promise<string> {
  return await until(`a ${status} "${taskType}" task`, async () =>
    (await tasks()).find((task) => task.taskType === taskType && task.status === status)?.taskId,
  );
}

async function waitForEvent(type: string): Promise<Envelope> {
  return await until(`a "${type}" event`, async () => {
    const { events } = await api<{ events: Envelope[] }>(
      `/api/events?types=${encodeURIComponent(type)}`,
    );
    return events[0];
  });
}

async function pipelines(): Promise<PipelineInstance[]> {
  return (await api<{ pipelines: PipelineInstance[] }>("/api/pipelines")).pipelines;
}

/**
 * A checkout to work a task in: the remote and branch the flow is about, so
 * `orchid claim` infers its way to the right task, and a dirty file so the code
 * checkpoints have something to capture.
 */
async function workedCheckout(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "orchid-worked-"));
  const git = (args: string[]) => runProcess("git", args, { cwd: dir });
  await git(["init", "--initial-branch", BRANCH]);
  await git(["remote", "add", "origin", `git@github.com:${OWNER}/${REPO}.git`]);
  await git([
    "-c",
    "user.email=t@example.com",
    "-c",
    "user.name=t",
    "commit",
    "--allow-empty",
    "-m",
    "init",
  ]);
  await writeFile(join(dir, "retry.ts"), "export const attempts = 3;\n");
  return dir;
}

describe("integration: the packed package, end to end", () => {
  test(
    "carries a labeled issue from the feeder to ReadyForReview",
    async () => {
      await startServer();

      // The watcher polled the stub on its first pass, and `implementIssue`
      // turned the issue into pending work.
      const ready = await waitForEvent("IssueReady");
      expect(ready.payload).toMatchObject({ owner: OWNER, repo: REPO, number: ISSUE.number });
      const implementId = await taskOfType("implementBranch");

      // Claimed from the checkout it belongs to: no id, no filters, just the git
      // context the CLI reads off the repository.
      const checkout = await workedCheckout();
      const claimed = await orchid(["claim"], checkout);
      expect(claimed.code, claimed.output).toBe(0);
      expect(claimed.output).toContain(`claimed ${implementId}  implementBranch`);

      // Two questions in one ask: one form for the human, one round trip for the
      // session, which blocks until the answers come back.
      const asking = orchidBackground([
        "ask",
        "--task",
        implementId,
        "--q",
        "base=which branch should this sit on?",
        "--q",
        "scope=fix the retry only, or the caller too?",
      ]);
      const askId = (await waitForOutput(asking, /asked (\S+)/))[1]!;
      await taskOfType("orchid.ask");

      const answered = await orchid([
        "answer",
        askId,
        "--base",
        "main",
        "--scope",
        "the retry only",
      ]);
      expect(answered.code, answered.output).toBe(0);
      expect(await asking.exited).toBe(0);
      expect(asking.output()).toContain("base: main");
      expect(asking.output()).toContain("scope: the retry only");

      // Completed from the checkout too, so the outcome carries a code checkpoint
      // of what the session changed.
      const implemented = await orchid(
        ["success", "--task", implementId, "--data", JSON.stringify({ branch: BRANCH })],
        checkout,
      );
      expect(implemented.code, implemented.output).toBe(0);
      expect((await waitForEvent("BranchImplemented")).payload).toMatchObject({ branch: BRANCH });

      const phases = await until("both checkpoint phases", async () => {
        const { events } = await api<{ events: Envelope[] }>(
          "/api/events?types=orchid.CodeCheckpointed",
        );
        const recorded = events.map((event) => (event.payload as { phase: string }).phase);
        return recorded.includes("claim") && recorded.includes("success") ? recorded : undefined;
      });
      expect(phases).toContain("claim");
      // The file contents the events refer to are served, so a UI can diff them.
      const after = await fetch(`${serverUrl}/changes/${implementId}/success/after/retry.ts`);
      expect(after.status).toBe(200);
      expect(await after.text()).toContain("export const attempts");

      // `BranchImplemented` spawned `finishBranch`: each stage dispatches on
      // entry and waits for the outcome it is named for.
      for (const stage of ["rebase", "lint", "test"]) {
        const stageId = await taskOfType(stage);
        const done = await orchid(["success", "--task", stageId]);
        expect(done.code, done.output).toBe(0);
      }

      const reviewable = await waitForEvent("ReadyForReview");
      expect(reviewable.payload).toMatchObject({ owner: OWNER, repo: REPO, branch: BRANCH });
      // One story, from the issue the watcher found to the branch a human reviews.
      expect(reviewable.correlationId).toBe(ready.id);
      expect((await tasks()).filter((task) => task.status === "succeeded")).toHaveLength(5);
    },
    CHAPTER_TIMEOUT_MS,
  );

  test(
    "survives a restart with a claimed task and an unanswered question",
    async () => {
      const first = await startServer();
      await waitForEvent("IssueReady");
      const implementId = await taskOfType("implementBranch");

      const checkout = await workedCheckout();
      expect((await orchid(["claim"], checkout)).code).toBe(0);

      const asking = orchidBackground([
        "ask",
        "--task",
        implementId,
        "--q",
        "base=which branch should this sit on?",
      ]);
      const askId = (await waitForOutput(asking, /asked (\S+)/))[1]!;
      await taskOfType("orchid.ask");

      // The process dies with work in flight — no shutdown, no chance to record
      // anything that was not already an event.
      first.child.kill("SIGKILL");
      expect(await first.exited).not.toBe(0);
      // The session's long poll went down with it, which is what `orchid wait` is
      // for.
      expect(await asking.exited).not.toBe(0);

      await startServer();

      // Both tasks came back out of the log: the claim and the question are
      // events, and the board is a fold.
      const replayed = await until("the board to replay", async () => {
        const board = await tasks();
        const parent = board.find((task) => task.taskId === implementId);
        const ask = board.find((task) => task.taskId === askId);
        return parent !== undefined && ask !== undefined ? { parent, ask } : undefined;
      });
      expect(replayed.parent.status).toBe("running");
      expect(replayed.ask.status).toBe("pending");

      // The question is still answerable, and the session resumes in place.
      const waiting = orchidBackground(["wait", askId]);
      const answered = await orchid(["answer", askId, "--base", "main"]);
      expect(answered.code, answered.output).toBe(0);
      expect(await waiting.exited).toBe(0);
      expect(waiting.output()).toContain("base: main");

      // No machine state is in the log, so every instance that was in flight is
      // abandoned at boot.
      const instances = await pipelines();
      expect(instances.length).toBeGreaterThan(0);
      expect(instances.every((instance) => instance.status === "abandoned")).toBe(true);

      // The work still lands: the outcome is recorded, the command succeeds, and
      // the dashboard's pipeline view shows it as orphaned for a human to
      // re-trigger.
      const late = await orchid([
        "success",
        "--task",
        implementId,
        "--data",
        JSON.stringify({ branch: BRANCH }),
      ]);
      expect(late.code, late.output).toBe(0);
      expect(late.output).toContain("orphaned outcome");

      const orphaned = await until("the orphaned outcome", async () =>
        (await pipelines())
          .flatMap((instance) => instance.orphanedOutcomes)
          .find((outcome) => outcome.taskId === implementId),
      );
      expect(orphaned.type).toBe("BranchImplemented");
    },
    CHAPTER_TIMEOUT_MS,
  );

  test(
    "gives one task to exactly one of two workers claiming at once",
    async () => {
      await startServer();
      await taskOfType("implementBranch");

      const [one, two] = await Promise.all([
        orchid(["claim", "--type", "implementBranch"]),
        orchid(["claim", "--type", "implementBranch"]),
      ]);

      const outcomes = [one, two].sort((a, b) => (a.code ?? 0) - (b.code ?? 0));
      expect(outcomes[0]!.code, outcomes[0]!.output).toBe(0);
      expect(outcomes[0]!.output).toContain("claimed ");
      // Its own exit code: a polling worker reads it as "nothing to do yet".
      expect(outcomes[1]!.code).toBe(2);
      expect(outcomes[1]!.output).toContain("no pending task");
    },
    CHAPTER_TIMEOUT_MS,
  );

  test("packs exactly what it publishes, with every entrypoint resolvable", async () => {
    const listed = await runProcess("tar", ["-tzf", tarball], { cwd: workspace });
    expect(listed.code, listed.output).toBe(0);
    const top = new Set(
      listed.output
        .split("\n")
        .filter((line) => line.startsWith("package/"))
        .map((line) => line.slice("package/".length).split("/")[0]),
    );
    expect([...top].sort()).toEqual([
      "CHANGELOG.md",
      "LICENSE",
      "README.md",
      "dashboard",
      "dist",
      "package.json",
      "templates",
    ]);

    const manifest = JSON.parse(
      await readFile(join(project, "node_modules", "event-orchid", "package.json"), "utf8"),
    ) as { engines: { node: string }; version: string };
    expect(manifest.engines.node).toBe(">=24");

    // Resolved from the installed project, through the `exports` map: the library,
    // the React client, and the dashboard's Vite root.
    const resolves = await runProcess(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `await import("event-orchid");
         for (const entry of ["event-orchid/react", "event-orchid/dashboard"]) {
           import.meta.resolve(entry);
         }`,
      ],
      { cwd: project },
    );
    expect(resolves.code, resolves.output).toBe(0);

    const version = await runProcess(projectOrchid, ["--version"], { cwd: neutralDir });
    expect(version.code, version.output).toBe(0);
    expect(version.output.trim()).toBe(manifest.version);
  });
});
