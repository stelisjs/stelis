import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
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
import { installStelis, packStelis } from "../../../test/helpers/packed.js";

const SMOKE_TIMEOUT_MS = 300_000;
const UI_TIMEOUT_MS = 90_000;

const database = testDatabase("create");
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const staleOutput = join(repoRoot, "stelis", "dist", "removed-long-ago.js");
const templateCache = join(repoRoot, "templates", "cookbook", "node_modules", ".vite");
let workspace: string;
let tarball: string;

beforeAll(async () => {
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
  await withAdmin(`CREATE DATABASE ${database.name}`);
  workspace = await mkdtemp(join(tmpdir(), "stelis-smoke-"));
  await writeFile(staleOutput, "export {};\n");
  await mkdir(templateCache, { recursive: true });
  await writeFile(join(templateCache, "results.json"), "{}\n");
  tarball = await packStelis(workspace);
}, SMOKE_TIMEOUT_MS);

afterAll(async () => {
  killSpawned();
  await rm(workspace, { recursive: true, force: true });
  await rm(templateCache, { recursive: true, force: true });
  await rm(staleOutput, { force: true });
  await withAdmin(`DROP DATABASE IF EXISTS ${database.name}`);
});

test("the tarball holds the build of the current sources and nothing installed under a template", async () => {
  const listed = await runProcess("tar", ["-tzf", tarball], { cwd: workspace });
  expect(listed.code, listed.output).toBe(0);
  const entries = listed.output.trim().split("\n");

  expect(entries).toContain("package/stelis/dist/cli/index.js");
  expect(entries).toContain("package/templates/cookbook/package.json");
  expect(entries).not.toContain("package/stelis/dist/removed-long-ago.js");
  expect(entries.filter((entry) => entry.includes("/node_modules/"))).toEqual([]);
});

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
  "`stelis create` scaffolds a project that installs and boots",
  async () => {
    const host = join(workspace, "host");
    const stelis = await installStelis(host, tarball);

    const created = await runProcess(stelis, ["create", "demo"], { cwd: host });
    expect(created.code, created.output).toBe(0);
    expect(created.output).toContain("cd demo");

    const project = join(host, "demo");
    expect((await readdir(project)).sort()).toEqual([
      ".claude",
      ".gitignore",
      ".mcp.json",
      "README.md",
      "bots",
      "commands",
      "config.ts",
      "docker-compose.yml",
      "events",
      "handlers",
      "package.json",
      "pnpm-workspace.yaml",
      "secrets.ts",
      "seedData.ts",
      "tests",
      "tsconfig.json",
      "ui",
    ]);

    const manifest = join(project, "package.json");
    const pkg = JSON.parse(await readFile(manifest, "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies["stelisjs"]).toBeDefined();
    pkg.dependencies["stelisjs"] = `file:${tarball}`;
    await writeFile(manifest, JSON.stringify(pkg, null, 2));

    const configPath = join(project, "config.ts");
    const config = await readFile(configPath, "utf8");
    await writeFile(configPath, config.replace(/port: 123\d/g, "port: 0"));

    const projectInstall = await runProcess("pnpm", ["install", "--prefer-offline"], {
      cwd: project,
    });
    expect(projectInstall.code, projectInstall.output).toBe(0);

    const tested = await runProcess("pnpm", ["test"], { cwd: project });
    expect(tested.code, tested.output).toBe(0);
    expect(tested.output).toContain("cookbook.test.ts");

    const projectStelis = join(project, "node_modules", ".bin", "stelis");
    const stubDir = fileURLToPath(new URL("../../../test/fixtures/claude-stub", import.meta.url));
    const server = spawnProcess(projectStelis, ["start"], {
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
      /stelis server\s+http:\/\/localhost:(\d+)[\s\S]*?dashboard\s+http:\/\/localhost:(\d+)[\s\S]*?cookbook\s+http:\/\/localhost:(\d+)/,
    );
    const [, apiPort, dashboardPort, cookbookPort] = summary;

    for (const port of [dashboardPort, cookbookPort]) {
      const page = await get(`http://localhost:${port}/`);
      expect(await page.text()).toContain(`<div id="root">`);
    }

    const api = `http://localhost:${apiPort}`;
    const health = await get(`${api}/api/health`);
    expect(await health.json()).toMatchObject({ ok: true });

    const again = await runProcess(stelis, ["create", "demo"], { cwd: host });
    expect(again.code).not.toBe(0);
    expect(again.output).toMatch(/already exists and is not empty/);

    server.child.kill("SIGINT");
    expect(await server.exited).toBe(0);
  },
  SMOKE_TIMEOUT_MS,
);
