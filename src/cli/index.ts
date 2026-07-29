#!/usr/bin/env node
// The `orchid` binary: the program every subcommand registers on, and the top
// level that turns a thrown failure into a printed message and an exit code.

import { readFileSync } from "node:fs";
import { Command } from "commander";
import { start } from "./start.js";
import { exitWithError } from "./shared.js";

const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

const program = new Command();
program
  .name("orchid")
  .description("Orchid — event-sourcing orchestration framework")
  .version(pkg.version);

program
  .command("start")
  .description("run the composed server: event log, pipelines, tasks, HTTP API")
  .action(async () => {
    const shutdown = onSignal();
    const running = await start();
    await shutdown(running.stop);
  });

/**
 * Watches for SIGINT/SIGTERM and returns a function that resolves once `stop`
 * has run — immediately if a signal already arrived while the caller was still
 * starting up. A second signal means the first shutdown is not finishing, so it
 * stops waiting and exits.
 */
function onSignal(): (stop: () => Promise<void>) => Promise<void> {
  let requested = false;
  let onRequest: (() => void) | undefined;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (requested) {
        console.error(`\nSecond ${signal} — exiting immediately.`);
        process.exit(1);
      }
      requested = true;
      console.log("\nShutting down…");
      onRequest?.();
    });
  }

  return (stop) =>
    new Promise((resolve, reject) => {
      onRequest = () => stop().then(resolve, reject);
      if (requested) onRequest();
    });
}

try {
  await program.parseAsync();
} catch (err) {
  exitWithError(err);
}
