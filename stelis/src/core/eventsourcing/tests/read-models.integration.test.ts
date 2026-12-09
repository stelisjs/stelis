import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  killSpawned,
  startServer,
  stopCli,
  testLog,
  type StartedCli,
  type TestLog,
} from "../../../../test/helpers/cli.js";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../../test/fixtures/${name}`, import.meta.url));
const project = fixture("read-model-project");
const pluginProject = fixture("plugin-read-model-project");

let log!: TestLog;
let dir!: string;

beforeEach(() => {
  log = testLog();
  dir = mkdtempSync(join(tmpdir(), "stelis-read-model-"));
});

afterEach(() => {
  killSpawned();
  log.remove();
  rmSync(dir, { recursive: true, force: true });
});

async function start(): Promise<StartedCli> {
  return await startServer(
    {
      STELIS_DB: log.file,
      STELIS_PORT: "0",
      ORDERS_DB: join(dir, "orders.db"),
    },
    project,
  );
}

async function listOrders(server: StartedCli): Promise<string[]> {
  const input = encodeURIComponent(JSON.stringify({}));
  const response = await fetch(
    `http://localhost:${server.port}/api/queries/ListOrders?input=${input}`,
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { ids: string[] }).ids;
}

async function placeOrder(server: StartedCli, id: string): Promise<void> {
  const response = await fetch(
    `http://localhost:${server.port}/api/commands?await=1`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "PlaceOrder", payload: { id } }),
    },
  );
  expect(((await response.json()) as { status: string }).status).toBe("done");
}

test("stelis start keeps a read model file up to date and a query handler reads it", async () => {
  const first = await start();
  expect(await listOrders(first)).toEqual(["seeded"]);

  await placeOrder(first, "a");
  await expect.poll(() => listOrders(first)).toEqual(["a", "seeded"]);
  await stopCli(first);

  const second = await start();
  expect(await listOrders(second)).toEqual(["a", "seeded"]);
  await placeOrder(second, "b");
  await expect.poll(() => listOrders(second)).toEqual(["a", "b", "seeded"]);
});

test("stelis start builds a plugin's read model file and the plugin's query handler reads it", async () => {
  const companiesDb = join(dir, "companies.db");
  const server = await startServer(
    {
      STELIS_DB: log.file,
      STELIS_PORT: "0",
      COMPANIES_DB: companiesDb,
    },
    pluginProject,
  );
  const findCompanies = async () => {
    const input = encodeURIComponent(JSON.stringify({}));
    const response = await fetch(
      `http://localhost:${server.port}/api/queries/catalogue.FindCompanies?input=${input}`,
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as { names: string[] }).names;
  };
  expect(existsSync(companiesDb)).toBe(true);
  expect(await findCompanies()).toEqual([]);

  const response = await fetch(
    `http://localhost:${server.port}/api/commands?await=1`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "catalogue.SaveCompany",
        payload: { id: "acme", name: "Acme" },
      }),
    },
  );
  expect(((await response.json()) as { status: string }).status).toBe("done");
  await expect.poll(findCompanies).toEqual(["Acme"]);
});
