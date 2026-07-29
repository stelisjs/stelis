#!/usr/bin/env node
// The `orchid` binary: the program every subcommand registers on, and the top
// level that turns a thrown failure into a printed message and an exit code.

import { readFileSync } from "node:fs";
import { Command } from "commander";
import { answer, type AnswerOptions } from "./answer.js";
import { claim, type ClaimOptions } from "./claim.js";
import { start } from "./start.js";
import { tasks, type TasksOptions } from "./tasks.js";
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

// A field filter's name is the project's own — a task input field, an ask's
// question key — so there is no option schema to declare it in. The commands
// below let those tokens through to `command.args` and parse them themselves;
// commander still takes each declared flag wherever on the line it appears.
const SERVER_FLAG = "the Orchid server to talk to (default: the project's port)";

program
  .command("tasks")
  .description("list tasks, with the command that takes each pending one")
  .usage("[--type <type>] [--<field> <value> ...]")
  .option("--type <type>", "only tasks of this type")
  .option("--server <url>", SERVER_FLAG)
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (options: TasksOptions, command: Command) => {
    await tasks(command.args, options);
  });

program
  .command("claim")
  .description("claim a pending task and print its prompt to paste into a session")
  .usage("[task-id] [--type <type>] [--<field> <value> ...] [--no-git-context]")
  .option("--type <type>", "only tasks of this type")
  .option("--server <url>", SERVER_FLAG)
  .option("--no-git-context", "do not filter by the checkout's owner/repo/branch")
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (options: ClaimOptions, command: Command) => {
    await claim(command.args, options);
  });

program
  .command("answer")
  .description("answer an ask's questions, one flag per question key")
  .usage('<ask-id> --<key> "answer" [--<key> "answer" ...]')
  .option("--server <url>", SERVER_FLAG)
  .allowUnknownOption()
  .allowExcessArguments()
  .action(async (options: AnswerOptions, command: Command) => {
    await answer(command.args, options);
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
