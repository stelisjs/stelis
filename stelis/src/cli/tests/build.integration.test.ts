import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vite-plus/test";
import { SERVED_UI } from "../../shared/served-ui.js";
import { runCli } from "../../../test/helpers/cli.js";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../test/fixtures/${name}`, import.meta.url));

const project = fixture("build-project");
const out = join(project, "dist");
const options = { cwd: project, env: { NODE_ENV: "production" } };

afterAll(() => rmSync(out, { recursive: true, force: true }));

function servedSettings(appName: string): unknown {
  const html = readFileSync(join(out, "ui", appName, "index.html"), "utf8");
  const script = html.match(
    new RegExp(`globalThis\\["${SERVED_UI}"\\] = (\\{.*?\\});`),
  )?.[1];
  expect(script, html).toBeDefined();
  return JSON.parse(script!);
}

function bundle(appName: string): string {
  const assets = join(out, "ui", appName, "assets");
  return readdirSync(assets)
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(assets, file), "utf8"))
    .join("\n");
}

test("stelis build writes every UI with the API URL it is given", async () => {
  const built = await runCli(
    ["build", "--url", "https://tiles.example.workers.dev/"],
    options,
  );

  expect(built.code, built.output).toBe(0);
  expect(built.output).toMatch(/studio\s+dist\/ui\/studio/);
  expect(built.output).toMatch(/items\s+dist\/ui\/items/);
  expect(servedSettings("studio")).toEqual({
    url: "https://tiles.example.workers.dev",
    statusBar: { background: "none" },
  });
  expect(servedSettings("items")).toEqual({
    url: "https://tiles.example.workers.dev",
    snapshot: "../ui-project/ui/items",
  });
  expect(bundle("studio")).toMatch(/app:\s*["'`]studio["'`]/);
  expect(bundle("studio")).not.toContain("stelisjs/react");
  expect(bundle("studio")).not.toContain(project);
});

test("without --url, a built page calls the origin that serves it", async () => {
  const built = await runCli(["build"], options);

  expect(built.code, built.output).toBe(0);
  expect(servedSettings("studio")).toEqual({
    statusBar: { background: "none" },
  });
});

test("a built page loads its assets relative to its own path", async () => {
  const built = await runCli(["build"], options);

  expect(built.code, built.output).toBe(0);
  const html = readFileSync(join(out, "ui", "studio", "index.html"), "utf8");
  expect(html).toMatch(/src="\.\/assets\//);
  expect(html).not.toMatch(/(src|href)="\/assets\//);
});

test("stelis build names every UI it cannot build, and builds none", async () => {
  const uiProject = fixture("ui-project");
  const built = await runCli(["build"], { cwd: uiProject });

  expect(built.code).toBe(1);
  expect(built.output).toContain('UI "gone" cannot be built');
  expect(existsSync(join(uiProject, "dist"))).toBe(false);
});
