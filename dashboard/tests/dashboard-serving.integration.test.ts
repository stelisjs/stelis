// The dashboard as a project declares it: `{ entrypoint: "event-orchid/dashboard" }`
// resolved out of `node_modules` and served by a spawned `orchid start`, through
// the same path as any other UI. What matters here is what a browser would get,
// so every assertion is an HTTP request.

import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  killSpawned,
  startServer,
  stopCli,
  testDatabase,
  waitForOutput,
  withAdmin,
  type StartedCli,
} from "../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("dashboard_test");
const projectDir = fileURLToPath(
  new URL("../../test/fixtures/dashboard-project", import.meta.url),
);

let cli!: StartedCli;
let port!: number;

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  cli = await startServer({ DATABASE_URL: testUrl, ORCHID_PORT: "0" }, projectDir);
  const match = await waitForOutput(cli, /dashboard\s+http:\/\/localhost:(\d+)/);
  port = Number(match[1]);
});

afterAll(async () => {
  killSpawned();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

async function get(path: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`http://localhost:${port}${path}`);
  return { status: response.status, body: await response.text() };
}

test("serves the package-shipped dashboard on its own port", async () => {
  const page = await get("/");
  expect(page.status).toBe(200);
  expect(page.body).toContain("<title>orchid dashboard</title>");
  expect(page.body).toContain('<script type="module" src="/src/main.tsx">');
});

test("its module graph resolves through the package tree", async () => {
  const entry = await get("/src/main.tsx");
  expect(entry.status).toBe(200);
  // Injected by the host: which orchid to talk to, and the name of the entry it
  // was mounted under.
  expect(entry.body).toContain(`http://localhost:${cli.port}`);
  expect(entry.body).toContain('"dashboard"');

  // `event-orchid/react` is the client of the orchid that is serving, and React
  // comes from that package's own tree — the project depends on neither.
  const client = entry.body.match(/["']([^"']*dist\/react\/index\.js[^"']*)["']/)?.[1];
  expect(client, entry.body).toBeDefined();
  expect((await get(client!)).status).toBe(200);

  const react = entry.body.match(/["']([^"']*react-dom[^"']*)["']/)?.[1];
  expect(react, entry.body).toBeDefined();
  expect((await get(react!)).status).toBe(200);

  // So does a dependency only the panels use: what the dashboard imports is a
  // dependency of orchid, and the project installing it declares none of them.
  const panels = await get("/src/table.tsx");
  expect(panels.status).toBe(200);
  const tanstack = panels.body.match(/["']([^"']*tanstack[^"']*)["']/)?.[1];
  expect(tanstack, panels.body).toBeDefined();
  expect((await get(tanstack!)).status).toBe(200);
});

// The terminal component loads xterm and its stylesheet only once a terminal is
// mounted, which is a request no other test makes: these are the specifiers Vite
// rewrote for the browser to follow, and every one has to be reachable.
test("the terminal component's lazy imports are served, stylesheet included", async () => {
  const entry = await get("/src/main.tsx");
  const client = entry.body.match(/["']([^"']*dist\/react\/index\.js[^"']*)["']/)![1]!;
  const clientBody = (await get(client)).body;

  const terminal = clientBody.match(/["']([^"']*dist\/react\/terminal\.js[^"']*)["']/)?.[1];
  expect(terminal, clientBody).toBeDefined();
  const module = await get(terminal!);
  expect(module.status).toBe(200);

  const lazy = [...module.body.matchAll(/import\(["']([^"']+)["']\)/g)].map(([, url]) => url!);
  expect(lazy.filter((url) => url.includes("xterm")), module.body).toHaveLength(3);
  expect(lazy.some((url) => url.includes(".css"))).toBe(true);
  for (const url of lazy) expect((await get(url)).status, url).toBe(200);
});

test("nothing in the serving path is special-cased for it", async () => {
  // The dashboard is a `ui` entry like any other, so its failures are the same
  // ones: an unknown path inside a Vite root falls back to the SPA entry.
  const missing = await get("/no/such/page");
  expect(missing.status).toBe(200);
  expect(missing.body).toContain("<title>orchid dashboard</title>");
  expect(cli.output()).not.toContain("unavailable");
});

// Last: it takes down the server the tests above share, and boots a second one.
test("a project that declares no dashboard boots without one", async () => {
  expect(await stopCli(cli)).toBe(0);

  const plain = await startServer(
    { DATABASE_URL: testUrl, ORCHID_PORT: "0", ORCHID_NO_DASHBOARD: "1" },
    projectDir,
  );
  expect(plain.output()).not.toContain("dashboard");
  expect(plain.output().toLowerCase()).not.toContain("unavailable");
  expect((await fetch(`http://localhost:${plain.port}/api/health`)).status).toBe(200);
  await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();

  expect(await stopCli(plain)).toBe(0);
});
