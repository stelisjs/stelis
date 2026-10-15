import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { Pool } from "pg";
import {
  killSpawned,
  startServer,
  stopCli,
  testDatabase,
  waitForOutput,
  withAdmin,
  type StartedCli,
} from "../../../../test/helpers/cli.js";
import { fileURLToPath } from "node:url";

const { name: testDb, url: testUrl } = testDatabase("ui_serving_test");
const projectDir = fileURLToPath(new URL("../../../../test/fixtures/ui-project", import.meta.url));

let pool!: Pool;
let cli!: StartedCli;
let ports!: { items: number; package: number; broken: number };

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });

  cli = await startServer({ DATABASE_URL: testUrl, STELIS_PORT: "0" }, projectDir);
  ports = {
    items: await uiPort("items"),
    package: await uiPort("demo-ui"),
    broken: await uiPort("gone"),
  };
});

afterAll(async () => {
  killSpawned();
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

async function uiPort(appName: string): Promise<number> {
  const match = await waitForOutput(cli, new RegExp(`${appName}\\s+http://localhost:(\\d+)`));
  return Number(match[1]);
}

async function get(port: number, path: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`http://localhost:${port}${path}`);
  return { status: res.status, body: await res.text() };
}

test("serves the relative-path UI and its whole module graph", async () => {
  const page = await get(ports.items, "/");
  expect(page.status).toBe(200);
  expect(page.body).toContain('<script type="module" src="/main.tsx">');

  const entry = await get(ports.items, "/main.tsx");
  expect(entry.status).toBe(200);
  const app = entry.body.match(/["'](\/@fs\/[^"']+App\.tsx[^"']*)["']/)?.[1];
  expect(app, entry.body).toBeDefined();

  const appModule = await get(ports.items, app!);
  expect(appModule.status).toBe(200);
  const client = appModule.body.match(/["'](\/@fs\/[^"']+src\/react\/index\.ts[^"']*)["']/)?.[1];
  expect(client, appModule.body).toBeDefined();
  expect((await get(ports.items, client!)).status).toBe(200);
});

test("injects the stelis URL and the entry's app name", async () => {
  const entry = await get(ports.items, "/main.tsx");

  expect(entry.body).toContain(`http://localhost:${cli.port}`);
  expect(entry.body).toContain('"items"');
});

test("resolves a package-shipped UI's imports through the package tree", async () => {
  const page = await get(ports.package, "/");
  expect(page.status).toBe(200);
  expect(page.body).toContain("<title>demo-ui</title>");

  const entry = await get(ports.package, "/main.tsx");
  expect(entry.status).toBe(200);
  expect(entry.body).toContain('"demo-ui"');

  const client = entry.body.match(/["']([^"']*dist\/react\/index\.js[^"']*)["']/)?.[1];
  expect(client, entry.body).toBeDefined();
  expect((await get(ports.package, client!)).status).toBe(200);

  const stylesheet = entry.body.match(/["']([^"']*dist\/react\/chat\.css[^"']*)["']/)?.[1];
  expect(stylesheet, entry.body).toBeDefined();
  const css = await get(ports.package, stylesheet!);
  expect(css.status).toBe(200);
  expect(css.body).toContain("Chat styles are bundled inside its shadow root.");

  const react = entry.body.match(/["']([^"']*deps\/react\.js[^"']*)["']/)?.[1];
  expect(react, entry.body).toBeDefined();
  expect((await get(ports.package, react!)).status).toBe(200);
});

test("every UI has an HMR socket of its own", async () => {
  const upgrade = (port: number) =>
    fetch(`http://localhost:${port}/`, {
      headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13" },
    });

  expect(cli.output()).not.toContain("WebSocket server error");
  for (const port of [ports.items, ports.package]) {
    await expect(upgrade(port)).rejects.toThrow();
  }
});

test("a UI whose entrypoint does not exist is the only thing that is down", async () => {
  const page = await get(ports.broken, "/");
  expect(page.status).toBe(503);
  expect(page.body).toContain('The "gone" UI is not available.');
  expect(cli.output()).toContain('UI "gone" is unavailable');

  const health = await fetch(`http://localhost:${cli.port}/api/health`);
  expect(health.status).toBe(200);
  expect((await get(ports.items, "/")).status).toBe(200);
});

test("stopping stelis closes the UI ports, with browsers still attached", async () => {
  for (const port of [ports.items, ports.package]) {
    const socket = new WebSocket(`ws://localhost:${port}/`, "vite-hmr");
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error(`no HMR socket on ${port}`));
    });
  }

  expect(await stopCli(cli)).toBe(0);

  await expect(fetch(`http://localhost:${ports.items}/`)).rejects.toThrow();
  await expect(fetch(`http://localhost:${ports.package}/`)).rejects.toThrow();
});
