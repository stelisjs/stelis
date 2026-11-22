import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const logDir = join(tmpdir(), "workshop-preview");
const port = "4334";
const uiPort = "4336";
const command =
  "pnpm install && pnpm build && cd templates/workshop && node ../../stelis/dist/cli/index.js start";

const pidFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".stelis",
  "preview.pid",
);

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

function emptyLog(): void {
  rmSync(logDir, { recursive: true, force: true });
  console.log(`Emptied the log in ${logDir}.`);
}

stopPrevious();
emptyLog();

const child = spawn("/bin/sh", ["-c", command], {
  stdio: "inherit",
  detached: true,
  env: {
    ...process.env,
    WORKSHOP_DB: join(logDir, "log.db"),
    WORKSHOP_PORT: port,
    WORKSHOP_UI_PORT: uiPort,
  },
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
