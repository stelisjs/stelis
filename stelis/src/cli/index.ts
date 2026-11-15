#!/usr/bin/env node
import { Command } from "commander";
import {
  assignChannelBots,
  channelHistory,
  channels,
  createChannel,
  deleteChannel,
  sendToChannel,
  type ChannelOptions,
  type CreateChannelOptions,
} from "./channel.js";
import { chat, chatHistory, chats, type ChatOptions, type ChatsOptions } from "./chat.js";
import { complete, type CompleteOptions } from "./complete.js";
import { create, DEFAULT_TEMPLATE, type CreateOptions } from "./create.js";
import { endSession, type EndSessionOptions } from "./end-session.js";
import { events, type EventsOptions } from "./events.js";
import { logs, type LogsOptions } from "./logs.js";
import { run, type RunOptions } from "./run.js";
import { runs, type RunsOptions } from "./runs.js";
import { say, type SayOptions } from "./say.js";
import { activity, type ActivityOptions } from "./activity.js";
import { start } from "./start.js";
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
  .option("--template <name>", "which template to scaffold from", DEFAULT_TEMPLATE)
  .action(async (name: string, options: CreateOptions) => await create(name, options));

program
  .command("start")
  .description("run the composed server: event log, handlers, process managers, bots, HTTP API")
  .action(async () => {
    const controller = new AbortController();
    const shutdown = onSignal(controller);
    const running = await start(process.cwd(), controller.signal);
    await shutdown(running.stop);
    process.exit();
  });

const SERVER_FLAG = "the Stelis server to talk to (default: the project's port)";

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
  .action(async (runId: string | undefined, options: RunsOptions) => await runs(runId, options));

dataCommand("events")
  .description("read the log: recent events, narrowed by type and payload field")
  .usage("[--type <type> ...] [--<field> <value> ...] [--from <position>] [--last <n>] [--json]")
  .option("--type <type>", "only events of this type; repeat for more", collect)
  .option("--from <position>", "history after this global position, however much of it")
  .option("--last <n>", "only the last <n> matches (default 20, unless --from is given)")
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
  .action(async (runId: string | undefined, options: LogsOptions) => await logs(runId, options));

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
  .action(
    async (chatId: string | undefined, options: { server?: string }) =>
      await chatHistory(chatId, options),
  );

program
  .command("chats")
  .description("list chats and their status")
  .usage("[--bot <name>]")
  .option("--bot <name>", "only this bot's chats")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: ChatsOptions) => await chats(options));

program
  .command("channels")
  .description("list channels and their bots")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: ChannelOptions) => await channels(options));

const channelCommand = program
  .command("channel")
  .description("create, change, delete and talk to channels: each message reaches every bot");

channelCommand
  .command("create")
  .description("create a channel")
  .usage("<name> [--bot <id> ...]")
  .argument("[name]", "the channel's name")
  .option("--bot <id>", "a bot to add; repeat for more", collect)
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (name: string | undefined, options: CreateChannelOptions) =>
      await createChannel(name, options),
  );

channelCommand
  .command("assign")
  .description("set the channel's bots, replacing the ones it has")
  .usage("<channel> <bot...>")
  .argument("[channel]", "the channel's id or name")
  .argument("[bots...]", "the bots the channel should have")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (channel: string | undefined, bots: string[], options: ChannelOptions) =>
      await assignChannelBots(channel, bots, options),
  );

channelCommand
  .command("delete")
  .description("delete a channel and stop its bots' running sessions")
  .usage("<channel>")
  .argument("[channel]", "the channel's id or name")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (channel: string | undefined, options: ChannelOptions) =>
      await deleteChannel(channel, options),
  );

channelCommand
  .command("send")
  .description("send a message to every bot in the channel")
  .usage('<channel> "text"')
  .argument("[channel]", "the channel's id or name")
  .argument("[text]", "the message")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (channel: string | undefined, text: string | undefined, options: ChannelOptions) =>
      await sendToChannel(channel, text, options),
  );

channelCommand
  .command("history")
  .description("print a channel's messages and its bots' replies, oldest first")
  .usage("<channel>")
  .argument("[channel]", "the channel's id or name")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (channel: string | undefined, options: ChannelOptions) =>
      await channelHistory(channel, options),
  );

program
  .command("say")
  .description("from a bot session: send a message into its chat; --wait prints the next one")
  .usage('[--chat <id>] [--wait] "text"')
  .argument("[text]", "the message")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--wait", "block until the user's next message arrives, and print it")
  .option("--server <url>", SERVER_FLAG)
  .action(async (text: string | undefined, options: SayOptions) => await say(text, options));

program
  .command("activity")
  .description("from a bot session: show what it is doing as the chat's status, until cleared")
  .usage('[--chat <id>] [--clear] "text"')
  .argument("[text]", "the status")
  .option("--clear", "take the status down")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(
    async (text: string | undefined, options: ActivityOptions) => await activity(text, options),
  );

program
  .command("end-session")
  .description("finish the bot session successfully")
  .usage("[--chat <id>] [--run <id>]")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(async (options: EndSessionOptions) => await endSession(options));

program
  .command("run")
  .description("from a bot session: call a tool and print its command outcome or query answer")
  .usage('<tool> --input \'{"…": "…"}\'')
  .argument("[tool]", "the command or query tool name")
  .option("--input <json>", "the command's payload, as a JSON object")
  .option("--chat <id>", "the chat (default: STELIS_CHAT_ID)")
  .option("--run <id>", "the session (default: STELIS_RUN_ID)")
  .option("--server <url>", SERVER_FLAG)
  .action(async (tool: string | undefined, options: RunOptions) => await run(tool, options));

for (const kind of ["success", "fail"] as const) {
  program
    .command(kind)
    .description(`complete a run through its ${kind === "success" ? "onSuccess" : "onFail"} event`)
    .usage('--run <id> [--data \'{"…": "…"}\']')
    .option("--run <id>", "the run being completed")
    .option("--data <json>", "the outcome's fields, as a JSON object")
    .option("--server <url>", SERVER_FLAG)
    .action(async (options: CompleteOptions) => await complete(kind, options));
}

function onSignal(controller: AbortController): (stop: () => Promise<void>) => Promise<void> {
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
