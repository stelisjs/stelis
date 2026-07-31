import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  testDatabase,
  waitForOutput,
  withAdmin,
  type SpawnedCli,
} from "../../../test/helpers/cli.js";

/**
 * The golden smoke test: this package, packed and installed the way a user
 * installs it, scaffolding a project that then boots. Nothing here reaches into
 * the repo — the CLI, the template and the library all come out of the tarball, so
 * a file missing from `files` fails here rather than after a publish.
 */

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

// A pack, a `pnpm install` of a whole project, a Postgres schema and a Vite dev
// server per UI. Minutes, not seconds — and all of it once, in this one test.
const SMOKE_TIMEOUT_MS = 300_000;
// A UI's port answers 503 until its Vite server has finished coming up behind it.
const UI_TIMEOUT_MS = 90_000;

const database = testDatabase("create");
let workspace: string;
const running: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
  await withAdmin(`CREATE DATABASE ${database.name}`);
  workspace = await mkdtemp(join(tmpdir(), "orchid-smoke-"));
});

afterAll(async () => {
  for (const child of running.splice(0)) child.kill("SIGKILL");
  await rm(workspace, { recursive: true, force: true });
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
});

function spawnIn(
  cwd: string,
  command: string,
  args: string[],
  env: Record<string, string> = {},
): SpawnedCli {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
  }) as ChildProcessWithoutNullStreams;
  running.push(child);

  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => (output += chunk));
  child.stderr.on("data", (chunk: string) => (output += chunk));

  return {
    child,
    exited: new Promise((resolve) => child.on("exit", resolve)),
    output: () => output,
  };
}

async function run(
  cwd: string,
  command: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<{ code: number | null; output: string }> {
  const cli = spawnIn(cwd, command, args, env);
  return { code: await cli.exited, output: cli.output() };
}

// The packed tarball, as `npm install <file>` would take it.
async function pack(): Promise<string> {
  const { code, output } = await run(repoRoot, "pnpm", [
    "pack",
    "--pack-destination",
    workspace,
  ]);
  expect(code, output).toBe(0);
  const tarball = (await readdir(workspace)).find((entry) => entry.endsWith(".tgz"));
  expect(tarball, `no tarball in ${workspace}: ${output}`).toBeDefined();
  return join(workspace, tarball!);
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
    const tarball = await pack();

    // A directory with the package installed, and nothing else: the CLI that
    // scaffolds is the published one.
    const host = join(workspace, "host");
    await mkdir(host);
    await writeFile(
      join(host, "package.json"),
      JSON.stringify({ name: "smoke-host", private: true }),
    );
    const installed = await run(host, "pnpm", ["add", "--prefer-offline", tarball]);
    expect(installed.code, installed.output).toBe(0);
    const orchid = join(host, "node_modules", ".bin", "orchid");

    const created = await run(host, orchid, ["create", "demo"]);
    expect(created.code, created.output).toBe(0);
    expect(created.output).toContain("cd demo");

    const project = join(host, "demo");
    // The documented layout, from the tarball's `templates/`.
    expect((await readdir(project)).sort()).toEqual([
      ".gitignore",
      "README.md",
      "config.ts",
      "docker-compose.yml",
      "events",
      "feeders",
      "package.json",
      "pipelines",
      "tasks",
      "tsconfig.json",
      "ui",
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

    const projectInstall = await run(project, "pnpm", ["install", "--prefer-offline"]);
    expect(projectInstall.code, projectInstall.output).toBe(0);

    const projectOrchid = join(project, "node_modules", ".bin", "orchid");
    const server = spawnIn(project, projectOrchid, ["start"], {
      DATABASE_URL: database.url,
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

    // The timer feeder emits its first `Tick` on start, which spawns the pipeline,
    // which dispatches the task — all of it before anyone waits out an interval.
    const listed = await waitForOutput(
      spawnIn(project, projectOrchid, ["tasks", "--server", `http://localhost:${apiPort}`]),
      /appendNote/,
    );
    expect(listed[0]).toContain("appendNote");

    // Scaffolding again, over a project that is now anything but empty.
    const again = await run(host, orchid, ["create", "demo"]);
    expect(again.code).not.toBe(0);
    expect(again.output).toMatch(/already exists and is not empty/);

    server.child.kill("SIGINT");
    expect(await server.exited).toBe(0);
  },
  SMOKE_TIMEOUT_MS,
);
