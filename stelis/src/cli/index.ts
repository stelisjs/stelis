#!/usr/bin/env node
import { text } from "node:stream/consumers";
import { Command } from "commander";
import { build, type BuildOptions } from "./build.js";
import {
  chat,
  chatHistory,
  channels,
  type ChatOptions,
  type ChatsOptions,
} from "./chat.js";
import { complete, type CompleteOptions } from "./complete.js";
import { copyLog, type CopyLogOptions } from "./copy-log.js";
import { create, DEFAULT_TEMPLATE, type CreateOptions } from "./create.js";
import {
  endSession,
  startTurn,
  type EndSessionOptions,
} from "./end-session.js";
import { events, type EventsOptions } from "./events.js";
import { logs, type LogsOptions } from "./logs.js";
import { migrate, type MigrateOptions } from "./migrate.js";
import { run, type RunOptions } from "./run.js";
import { runs, type RunsOptions } from "./runs.js";
import { say, type SayOptions } from "./say.js";
import { activity, type ActivityOptions } from "./activity.js";
import { start, type StartOptions } from "./start.js";
import { exitWithError, stelisVersion } from "./shared.js";

const program = new Command();
program
  .name("stelis")
  .description("Stelis, an event-sourcing orchestration framework")
  .version(stelisVersion)
  .enablePositionalOptions();

program
  .command("create")
  .description("scaffold a new project from a bundled template")
  .usage("<name> [--template <template>]")
  .argument("<name>", "the directory to create, and the project's name")
  .option(
    "--template <name>",
    "which template to scaffold from",
    DEFAULT_TEMPLATE,
  )
  .action(
    async (name: string, options: CreateOptions) => await create(name, options),
  );

program
  .command("start")
  .description(
    "run the composed server: event log, handlers, process managers, bots, HTTP API",
  )
  .usage("[group...] [--api] [--name <machine>] [--port <n>]")
  .argument(
    "[group...]",
    "the groups to run (default: the API and every group)",
  )
  .option(
    "--api",
    "run the API: UIs, and the handlers and process managers outside every group",
  )
  .option(
    "--name <machine>",
    "this process's name for a handler's `machine` (default: the host name)",
  )
  .option("--port <n>", "the port to serve on (default: the config's port)")
  .action(async (groups: string[], options: StartOptions) => {
    const controller = new AbortController();
    const shutdown = onSignal(controller);
    const running = await start(
      process.cwd(),
      controller.signal,
      options,
      groups,
    );
    await shutdown(running.stop);
    process.exit();
  });

program
  .command("build")
  .description(
    "build every UI in `config.ui` into dist/ui/<name> for a static host",
  )
  .usage("[--url <api url>]")
  .option(
    "--url <url>",
    "the API the pages call (default: the origin that serves them)",
  )
  .action(async (options: BuildOptions) => await build(options));

program
  .command("migrate")
  .description(
    "rewrite the event log so every event is at its current schema version; with STELIS_API_URL set, the API at that URL rewrites its own log",
  )
  .usage("[--dry-run]")
  .option("--dry-run", "print what would be upcast and write nothing")
  .action(async (options: MigrateOptions) => await migrate(options));

program
  .command("copy-log")
  .description(
    "copy a whole log, its entries and run logs, into an empty store",
  )
  .usage("--from <db> --to <db>")
  .option(
    "--from <db>",
    "the log to copy: a SQLite file path, a Postgres URL, or an API URL reached with STELIS_TOKEN",
  )
  .option(
    "--to <db>",
    "the empty store to copy into: a SQLite file path, a Postgres URL, or an API URL reached with STELIS_TOKEN",
  )
  .action(async (options: CopyLogOptions) => await copyLog(options));

const SERVER_FLAG =
  "the Stelis server to talk to (default: the project's port)";

function dataCommand(name: string): Command {
  return program
    .command(name)
    .option("--server <url>", SERVER_FLAG)
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false);
}

const HELP_FLAGS = ["--help", "-h"];

function helpRequested(tokens: readonly string[]): boolean {
  return tokens.length === 1 && HELP_FLAGS.includes(tokens[0]);
}

program
  .command("runs")
  .description("list runs, handler steps and bot sessions, or show one in full")
  .usage("[run-id] [--type <type>]")
  .argument("[run-id]", "the run to show: status, tags, outcome, command")
  .option("--type <type>", "only runs of this type")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (runId: string | undefined, options: RunsOptions) =>
      await runs(runId, options),
  );

dataCommand("events")
  .description(
    "read the log: recent events, narrowed by type and payload field",
  )
  .usage(
    "[--type <type> ...] [--<field> <value> ...] [--from <position>] [--last <n>] [--json]",
  )
  .option("--type <type>", "only events of this type; repeat for more", collect)
  .option(
    "--from <position>",
    "history after this global position, however much of it",
  )
  .option(
    "--last <n>",
    "only the last <n> matches (default 20, unless --from is given)",
  )
  .option("--json", "print whole envelopes as JSON, for jq")
  .action(async (options: EventsOptions, command: Command) => {
    if (helpRequested(command.args)) {
      return command.outputHelp();
    }
    await events(command.args, options);
  });

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

program
  .command("logs")
  .description("print what a run wrote")
  .usage("<run-id> [--plain]")
  .argument("[run-id]", "the run whose output to print")
  .option("--plain", "strip the escape sequences, for a pipe or a file")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (runId: string | undefined, options: LogsOptions) =>
      await logs(runId, options),
  );

const chatCommand = program
  .command("chat")
  .description("talk to a bot: stdin lines in, the bots' replies out")
  .usage("<bot> [--channel <id>] [--stop]")
  .argument("[bot]", "the bot to open a channel with")
  .option("--channel <id>", "continue this channel instead of opening one")
  .option("--stop", "kill the channel's running sessions and exit")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (bot: string | undefined, options: ChatOptions) =>
      await chat(bot, options),
  );

chatCommand
  .command("history")
  .description("print a channel, oldest first")
  .usage("<channel-id> [--thread <message-id>]")
  .argument("[channel-id]", "the channel to print")
  .option(
    "--thread <message-id>",
    "print the thread under this message instead",
  )
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (
      channelId: string | undefined,
      options: { server?: string; thread?: string },
    ) => await chatHistory(channelId, options),
  );

program
  .command("channels")
  .description("list channels and their status")
  .usage("[--bot <name>]")
  .option("--bot <name>", "only the channels this bot is subscribed to")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: ChatsOptions) => await channels(options));

program
  .command("say")
  .description("from a bot session: send a message into its thread or channel")
  .usage('[--channel <id>] "text"')
  .argument("[text]", "the message")
  .option("--channel <id>", "the channel (default: STELIS_CHANNEL_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (text: string | undefined, options: SayOptions) =>
      await say(text, options),
  );

program
  .command("activity")
  .description(
    "from a bot session: show what it is doing as the channel's status, until cleared",
  )
  .usage('[--channel <id>] [--clear] "text"')
  .argument("[text]", "the status")
  .option("--clear", "take the status down")
  .option("--channel <id>", "the channel (default: STELIS_CHANNEL_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (text: string | undefined, options: ActivityOptions) =>
      await activity(text, options),
  );

program
  .command("start-turn")
  .description(
    "as a Claude Code UserPromptSubmit hook: record that the session of a workflow stage works again",
  )
  .usage("[--run <id>]")
  .option("--channel <id>", "the channel (default: STELIS_CHANNEL_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: EndSessionOptions) => await startTurn(options));

program
  .command("end-session")
  .description(
    "finish the bot session's turn: in a channel the session ends, and the session of a workflow stage waits for an answer unless it finished the stage; as a Claude Code Stop hook, leave it running while one of its background agents runs",
  )
  .usage("[--channel <id>] [--run <id>]")
  .option("--channel <id>", "the channel (default: STELIS_CHANNEL_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (options: EndSessionOptions) =>
      await endSession(
        options,
        process.stdin.isTTY ? "" : await text(process.stdin),
      ),
  );

program
  .command("run")
  .description(
    "from a bot session: call a tool and print its command outcome or query answer",
  )
  .usage('<tool> --input \'{"…": "…"}\'')
  .argument("[tool]", "the command or query tool name")
  .option("--input <json>", "the command's payload, as a JSON object")
  .option("--channel <id>", "the channel (default: STELIS_CHANNEL_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (tool: string | undefined, options: RunOptions) =>
      await run(tool, options),
  );

for (const kind of ["success", "fail"] as const) {
  program
    .command(kind)
    .description(
      `${kind === "success" ? "succeed" : "fail"} a run, with data its run type's ${kind === "success" ? "success" : "failure"} schema accepts`,
    )
    .usage('--run <id> [--data \'{"…": "…"}\']')
    .option("--run <id>", "the run being completed")
    .option(
      "--data <json>",
      "the run's success or failure data, as a JSON object",
    )
    .option("--server <url>", SERVER_FLAG)
    .action(async (options: CompleteOptions) => await complete(kind, options));
}

function onSignal(
  controller: AbortController,
): (stop: () => Promise<void>) => Promise<void> {
  let requested = false;
  let onRequest: (() => void) | undefined;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (requested) {
        console.error(`\nSecond ${signal}. Exiting immediately.`);
        process.exit(1);
      }
      requested = true;
      controller.abort();
      console.log("\nShutting down…");
      onRequest?.();
    });
  }

  return (stop) =>
    new Promise((resolve, reject) => {
      onRequest = () => stop().then(resolve, reject);
      if (requested) {
        onRequest();
      }
    });
}

try {
  await program.parseAsync(process.argv);
} catch (err) {
  exitWithError(err);
}
