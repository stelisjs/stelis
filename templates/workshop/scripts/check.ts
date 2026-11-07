import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";

function usage(): never {
  console.error("Usage: node scripts/check.ts <log file> <command>");
  process.exit(2);
}

const [file = usage(), command = usage()] = process.argv.slice(2);

mkdirSync(dirname(file), { recursive: true });
const log = createWriteStream(file);
console.log(`$ ${command}`);
const child = spawn("/bin/sh", ["-c", command], { stdio: ["inherit", "pipe", "pipe"] });
for (const stream of [child.stdout, child.stderr]) {
  stream.pipe(process.stdout, { end: false });
  stream.pipe(log, { end: false });
}
child.on("exit", (code, signal) => {
  log.end(() => process.exit(code ?? (signal ? 1 : 0)));
});
