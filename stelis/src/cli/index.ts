#!/usr/bin/env node
// The `stelis` binary: the program every subcommand registers on, and the top
// level that turns a thrown failure into a printed message and an exit code.

import { Command } from "commander";
import { answer, type AnswerOptions } from "./answer.js";
import { ask, type AskOptions } from "./ask.js";
import { chat, chatHistory, chats, type ChatOptions, type ChatsOptions } from "./chat.js";
import { claim, type ClaimOptions } from "./claim.js";
import { complete, type CompleteOptions } from "./complete.js";
import { create, DEFAULT_TEMPLATE, type CreateOptions } from "./create.js";
import { events, type EventsOptions } from "./events.js";
import { logs, type LogsOptions } from "./logs.js";
import { run, type RunOptions } from "./run.js";
import { say, type SayOptions } from "./say.js";
import { start } from "./start.js";
import { task, type TaskOptions } from "./task.js";
import { tasks, type TasksOptions } from "./tasks.js";
import { wait, type WaitOptions } from "./wait.js";
import { exitWithError, stelisVersion } from "./shared.js";

const program = new Command();
program
  .name("stelis")
  .description("Stelis, an event-sourcing orchestration framework")
  .version(stelisVersion)
  // Keeps `--version` a program flag rather than one commander also answers
  // anywhere in a subcommand's arguments, where it is a field name like any other.
  .enablePositionalOptions();

program
  .command("create")
  .description("scaffold a new project from a bundled template")
  .usage("<name> [--template <template>]")
  .argument("<name>", "the directory to create, and the project's name")
  .option("--template <name>", "which template to scaffold from", DEFAULT_TEMPLATE)
  .action(async (name: string, options: CreateOptions) => await create(name, options));

program
  .command("start")
  .description("run the composed server: event log, workflows, tasks, HTTP API")
  .action(async () => {
    const shutdown = onSignal();
    const running = await start();
    await shutdown(running.stop);
  });

// A field filter's name is the project's own, a task input field or an ask's
// question key, so there is no option schema to declare it in. The commands
// below let those tokens through to `command.args` and parse them themselves;
// commander still takes each declared flag wherever on the line it appears.
const SERVER_FLAG = "the Stelis server to talk to (default: the project's port)";

/**
 * A subcommand whose remaining `--<name> <value>` tokens are data. Commander's own
 * `--help` is off for them: a name it answers for itself would print a usage
 * message and exit successfully instead of filtering on that field or answering
 * that question. A lone `--help`, being nobody's field name, still prints help.
 */
function dataCommand(name: string): Command {
  return program
    .command(name)
    .option("--server <url>", SERVER_FLAG)
    .allowUnknownOption()
    .allowExcessArguments()
    .helpOption(false);
}

const HELP_FLAGS = ["--help", "-h"];

// Whether the tokens ask for help rather than carrying a field named `help`.
function helpRequested(tokens: readonly string[]): boolean {
  return tokens.length === 1 && HELP_FLAGS.includes(tokens[0]);
}

// The flag names a command declares, and so the names its arguments cannot spell.
// Read off commander rather than repeated, so the two cannot drift apart.
function declaredFlags(command: Command): string[] {
  return command.options
    .map((option) => option.long?.replace(/^--(no-)?/, ""))
    .filter((name): name is string => name !== undefined);
}

dataCommand("tasks")
  .description("list tasks, with the command that takes each pending one")
  .usage("[--type <type>] [--<field> <value> ...] [--wait]")
  .option("--type <type>", "only tasks of this type")
  .option("--wait", "block until a matching task is claimable, then print it")
  .action(async (options: TasksOptions, command: Command) => {
    if (helpRequested(command.args)) return void command.outputHelp();
    await tasks(command.args, options);
  });

dataCommand("events")
  .description("read the log: recent events, narrowed by type and payload field")
  .usage("[--type <type> ...] [--<field> <value> ...] [--from <position>] [--last <n>] [--json]")
  .option("--type <type>", "only events of this type; repeat for more", collect)
  .option("--from <position>", "history after this global position, however much of it")
  .option("--last <n>", "only the last <n> matches (default 20, unless --from is given)")
  .option("--json", "print whole envelopes as JSON, for jq")
  .action(async (options: EventsOptions, command: Command) => {
    if (helpRequested(command.args)) return void command.outputHelp();
    await events(command.args, options);
  });

program
  .command("task")
  .description("show one task in full: status, input, claim, outcome, workflow")
  .usage("<task-id>")
  .argument("[task-id]", "the task to show")
  .option("--server <url>", SERVER_FLAG)
  .action(async (taskId: string | undefined, options: TaskOptions) => await task(taskId, options));

dataCommand("claim")
  .description("claim a pending task and print its prompt to paste into a session")
  .usage("[task-id] [--type <type>] [--<field> <value> ...] [--no-git-context]")
  .option("--type <type>", "only tasks of this type")
  .option("--no-git-context", "do not filter by the checkout's owner/repo/branch")
  .action(async (options: ClaimOptions, command: Command) => {
    if (helpRequested(command.args)) return void command.outputHelp();
    await claim(command.args, options);
  });

dataCommand("answer")
  .description("answer an ask's questions, one flag per question key")
  .usage('<ask-id> --<key> "answer" [--<key> "answer" ...]')
  .action(async (options: AnswerOptions, command: Command) => {
    if (helpRequested(command.args)) return void command.outputHelp();
    await answer(command.args, options, declaredFlags(command));
  });

// Collects a repeated flag in the order given, since a question is one of
// several the same ask poses.
function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

// Unlike the commands above, every flag here is the CLI's own, since a question's key
// travels inside a `--q` value, so commander parses the whole line.
program
  .command("ask")
  .description("ask the human one or more questions, and wait in place for the answers")
  .usage('--task <id> --q <key>="question" [--q <key>="question" ...]')
  .option("--task <id>", "the task the questions come from")
  .option("--q <key=question>", "a question, answered under <key>; repeat for more", collect)
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: AskOptions) => await ask(options));

program
  .command("logs")
  .description("print what the run working a task wrote")
  .usage("<task-id> [--plain]")
  .argument("[task-id]", "the task whose session output to print")
  .option("--plain", "strip the escape sequences, for a pipe or a file")
  .option("--server <url>", SERVER_FLAG)
  .action(async (taskId: string | undefined, options: LogsOptions) => await logs(taskId, options));

program
  .command("wait")
  .description("resume waiting for an ask's answers, or for a tool's workflow to end")
  .usage("<ask-id | workflow-id>")
  .argument("[id]", "the ask or workflow instance to wait on, or any task id in fact")
  .option("--server <url>", SERVER_FLAG)
  .action(async (id: string | undefined, options: WaitOptions) => await wait(id, options));

const chatCommand = program
  .command("chat")
  .description("talk to a bot: stdin lines in, the bot's replies out")
  .usage("<bot> [--chat <id>] [--stop]")
  .argument("[bot]", "the bot to open a chat with")
  .option("--chat <id>", "continue this chat instead of opening one")
  .option("--stop", "kill the chat's running session and exit")
  .option("--server <url>", SERVER_FLAG)
  .action(async (bot: string | undefined, options: ChatOptions) => await chat(bot, options));

chatCommand
  .command("history")
  .description("print a chat, oldest first")
  .usage("<chat-id>")
  .argument("[chat-id]", "the chat to print")
  .option("--server <url>", SERVER_FLAG)
  .action(async (chatId: string | undefined, options: { server?: string }) => await chatHistory(chatId, options));

program
  .command("chats")
  .description("list chats and their status")
  .usage("[--bot <name>]")
  .option("--bot <name>", "only this bot's chats")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: ChatsOptions) => await chats(options));

program
  .command("say")
  .description("from a bot session: send a message into its chat; --wait prints the next one")
  .usage('[--chat <id>] [--wait] "text"')
  .argument("[text]", "the message")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--task <id>", "the session (default: STELIS_TASK_ID)")
  .option("--wait", "block until the user's next message arrives, and print it")
  .option("--server <url>", SERVER_FLAG)
  .action(async (text: string | undefined, options: SayOptions) => await say(text, options));

program
  .command("run")
  .description("from a bot session: start a tool workflow and print its workflow id")
  .usage("<workflow> --input '{\"…\": \"…\"}'")
  .argument("[workflow]", "the tool's workflow name")
  .option("--input <json>", "the command's payload, as a JSON object")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--task <id>", "the session (default: STELIS_TASK_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(async (workflow: string | undefined, options: RunOptions) => await run(workflow, options));

for (const kind of ["success", "fail"] as const) {
  program
    .command(kind)
    .description(`complete a task through its ${kind === "success" ? "onSuccess" : "onFail"} event`)
    .usage("--task <id> [--data '{\"…\": \"…\"}']")
    .option("--task <id>", "the task being completed")
    .option("--data <json>", "the outcome's fields, as a JSON object")
    .option("--server <url>", SERVER_FLAG)
    .action(async (options: CompleteOptions) => await complete(kind, options));
}

/**
 * Watches for SIGINT/SIGTERM and returns a function that resolves once `stop`
 * has run, immediately if a signal already arrived while the caller was still
 * starting up. A second signal means the first shutdown is not finishing, so it
 * stops waiting and exits.
 */
function onSignal(): (stop: () => Promise<void>) => Promise<void> {
  let requested = false;
  let onRequest: (() => void) | undefined;

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (requested) {
        console.error(`\nSecond ${signal}. Exiting immediately.`);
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
  await program.parseAsync(process.argv);
} catch (err) {
  exitWithError(err);
}
