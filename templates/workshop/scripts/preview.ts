import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const database = "postgres://stelis:stelis@localhost:5433/preview";
const port = "4334";
const uiPort = "4336";
const command =
  "pnpm install && pnpm build && cd templates/workshop && node ../../stelis/dist/cli/index.js start";

const pidFile = join(dirname(fileURLToPath(import.meta.url)), "..", ".stelis", "preview.pid");

function stopPrevious(): void {
  let pid: number;
  try {
    pid = Number(readFileSync(pidFile, "utf8"));
  } catch {
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
    console.log(`Stopped the previous preview (${pid}).`);
  } catch {
    return;
  }
}

async function resetDatabase(): Promise<void> {
  const url = new URL(database);
  const name = url.pathname.slice(1);
  url.pathname = "/postgres";
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
  } finally {
    await client.end();
  }
  console.log(`Emptied database ${name}.`);
}

stopPrevious();
await resetDatabase();

const child = spawn("/bin/sh", ["-c", command], {
  stdio: "inherit",
  detached: true,
  env: { ...process.env, WORKSHOP_DB: database, WORKSHOP_PORT: port, WORKSHOP_UI_PORT: uiPort },
});
mkdirSync(dirname(pidFile), { recursive: true });
writeFileSync(pidFile, String(child.pid));

const stop = () => child.pid && process.kill(-child.pid, "SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", (code, signal) => {
  rmSync(pidFile, { force: true });
  process.exit(code ?? (signal ? 1 : 0));
});
