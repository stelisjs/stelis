import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  killSpawned,
  runProcess,
  spawnProcess,
  testDatabase,
  waitForOutput,
  withAdmin,
} from "../../../test/helpers/cli.js";
import { installOrchid, packOrchid } from "../../../test/helpers/packed.js";

/**
 * The golden smoke test: this package, packed and installed the way a user
 * installs it, scaffolding a project that then boots. Nothing here reaches into
 * the repo: the CLI, the template and the library all come out of the tarball, so
 * a file missing from `files` fails here rather than after a publish.
 */

// A pack, a `pnpm install` of a whole project, a Postgres schema and a Vite dev
// server per UI. Minutes, not seconds, and all of it once in this one test.
const SMOKE_TIMEOUT_MS = 300_000;
// A UI's port answers 503 until its Vite server has finished coming up behind it.
const UI_TIMEOUT_MS = 90_000;
const POLL_TIMEOUT_MS = 20_000;

const database = testDatabase("create");
let workspace: string;

beforeAll(async () => {
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
  await withAdmin(`CREATE DATABASE ${database.name}`);
  workspace = await mkdtemp(join(tmpdir(), "orchid-smoke-"));
});

afterAll(async () => {
  killSpawned();
  await rm(workspace, { recursive: true, force: true });
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
});

// Polls until `read` answers with something: an outcome reaches a pipeline through
// the bus, which the caller only sees once it has.
async function until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = await read();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// Retries until the UI's Vite server is behind its port.
async function get(url: string): Promise<Response> {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  let last = "";
  while (Date.now() < deadline) {
    const response = await fetch(url).catch((err: Error) => {
      last = err.message;
      return undefined;
    });
    if (response?.ok) return response;
    last = response ? `${response.status} ${await response.text()}` : last;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} never answered 200. Last: ${last}`);
}

test(
  "`orchid create` scaffolds a project that installs and boots",
  async () => {
    const tarball = await packOrchid(workspace);

    // A directory with the package installed, and nothing else: the CLI that
    // scaffolds is the published one.
    const host = join(workspace, "host");
    const orchid = await installOrchid(host, tarball);

    const created = await runProcess(orchid, ["create", "demo"], { cwd: host });
    expect(created.code, created.output).toBe(0);
    expect(created.output).toContain("cd demo");

    const project = join(host, "demo");
    // The documented layout, from the tarball's `templates/`.
    expect((await readdir(project)).sort()).toEqual([
      ".claude",
      ".gitignore",
      "README.md",
      "config.ts",
      "docker-compose.yml",
      "events",
      "package.json",
      "pipelines",
      "pnpm-workspace.yaml",
      "scripts",
      "tasks",
      "tsconfig.json",
      "ui",
      "workflows",
    ]);

    // The template pins the library to the version that scaffolded it, which is
    // unpublished here; the tarball is that version.
    const manifest = join(project, "package.json");
    const pkg = JSON.parse(await readFile(manifest, "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies["event-orchid"]).toBeDefined();
    pkg.dependencies["event-orchid"] = `file:${tarball}`;
    await writeFile(manifest, JSON.stringify(pkg, null, 2));

    // Ports the developer's own `orchid start` may already hold are no use to a
    // test; 0 means "any free one", which the summary then reports.
    const configPath = join(project, "config.ts");
    const config = await readFile(configPath, "utf8");
    await writeFile(configPath, config.replace(/port: 123\d/g, "port: 0"));

    const projectInstall = await runProcess("pnpm", ["install", "--prefer-offline"], {
      cwd: project,
    });
    expect(projectInstall.code, projectInstall.output).toBe(0);

    // The template's own suite, folding its projection, and the first thing to
    // resolve `event-orchid/testing` out of the tarball rather than the repo.
    const tested = await runProcess("pnpm", ["test"], { cwd: project });
    expect(tested.code, tested.output).toBe(0);
    expect(tested.output).toContain("projection.test.ts");

    const projectOrchid = join(project, "node_modules", ".bin", "orchid");
    // The template's `sessionConfig` claims the task and then runs `claude`;
    // the stub stands in for the binary, and the sleep keeps the session alive for
    // the whole smoke test.
    const stubDir = fileURLToPath(new URL("../../../test/fixtures/claude-stub", import.meta.url));
    const server = spawnProcess(projectOrchid, ["start"], {
      cwd: project,
      env: {
        DATABASE_URL: database.url,
        PATH: `${stubDir}${delimiter}${process.env.PATH}`,
        CLAUDE_STUB_ARGV: "/dev/null",
        CLAUDE_STUB_SLEEP: "600",
      },
    });
    const summary = await waitForOutput(
      server,
      /orchid server\s+http:\/\/localhost:(\d+)[\s\S]*?dashboard\s+http:\/\/localhost:(\d+)[\s\S]*?notes\s+http:\/\/localhost:(\d+)/,
    );
    const [, apiPort, dashboardPort, notesPort] = summary;

    // Both UIs are served in-process by the project's own orchid: the dashboard
    // out of the installed package, `notes` out of the project.
    for (const port of [dashboardPort, notesPort]) {
      const page = await get(`http://localhost:${port}/`);
      expect(await page.text()).toContain(`<div id="root">`);
    }

    const api = `http://localhost:${apiPort}`;
    // A `Tick` starts the template's loop, the way the `notes` UI's button does:
    // it spawns the pipeline, which dispatches the task. The `tick` cron may add
    // its own, so everything below selects by task type.
    const ticked = await fetch(`${api}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "Tick", payload: { n: 1 }, origin: "ui:notes" }),
    });
    expect(ticked.status, await ticked.text()).toBe(200);

    const listed = await waitForOutput(
      spawnProcess(projectOrchid, ["tasks", "--server", api], { cwd: project }),
      /appendNote/,
    );
    expect(listed[0]).toContain("appendNote");

    // The template's `sessionConfig` gave that dispatch its own session, which
    // claimed the task it was spawned for: health the dashboard reads, and a
    // claim origin naming the same task.
    const claimed = await until("the task session to claim its task", async () => {
      const { tasks } = (await (await get(`${api}/api/tasks`)).json()) as {
        tasks: { taskId: string; taskType: string; status: string; claimedBy?: string }[];
      };
      return tasks.find((task) => task.taskType === "appendNote" && task.status === "running");
    });
    expect(claimed.claimedBy).toBe(`session:${claimed.taskId}`);

    const { sessions } = (await (await get(`${api}/api/sessions`)).json()) as {
      sessions: { taskId: string; taskType: string; status: string }[];
    };
    // Filtered: the snapshot also carries any `tick` cron runs that have fired.
    expect(sessions.filter((session) => session.taskType === "appendNote")).toEqual([
      expect.objectContaining({
        taskId: claimed.taskId,
        taskType: "appendNote",
        status: "running",
      }),
    ]);

    // The rest of the template README's loop: the outcome is reported, here by
    // the test standing in for the session, and the pipeline instance waiting
    // on it finishes.
    const reported = await runProcess(
      projectOrchid,
      [
        "success",
        "--task",
        claimed.taskId,
        "--data",
        JSON.stringify({ line: "tick noted" }),
        "--server",
        api,
      ],
      { cwd: project },
    );
    expect(reported.code, reported.output).toBe(0);

    const finished = await until("the pipeline instance to finish", async () => {
      const { pipelines } = (await (await get(`${api}/api/pipelines`)).json()) as {
        pipelines: { name: string; status: string }[];
      };
      return pipelines.find(
        (instance) => instance.name === "noteOnTick" && instance.status !== "running",
      );
    });
    expect(finished.status).toBe("done");

    // The template's `tick` script is the packaged `emit`/`readEvents`: run out of
    // band it finds this server on its own and stamps the file it came from.
    const ran = await fetch(`${api}/api/crons/tick/run`, { method: "POST" });
    expect(ran.status, await ran.text()).toBe(202);
    await until("the tick script's own Tick", async () => {
      const { events } = (await (await get(`${api}/api/events?types=Tick`)).json()) as {
        events: { origin: string }[];
      };
      return events.find((event) => event.origin === "script:tick.ts");
    });

    // Scaffolding again, over a project that is now anything but empty.
    const again = await runProcess(orchid, ["create", "demo"], { cwd: host });
    expect(again.code).not.toBe(0);
    expect(again.output).toMatch(/already exists and is not empty/);

    server.child.kill("SIGINT");
    expect(await server.exited).toBe(0);
  },
  SMOKE_TIMEOUT_MS,
);
