import type { BotToolResult } from "../core/eventsourcing/services/send-command.js";
import { parseData } from "./complete.js";
import {
  ApiError,
  CliError,
  fromEnv,
  issueLines,
  request,
  resolveBaseUrl,
} from "./shared.js";

export interface RunOptions {
  input?: string;
  channel?: string;
  run?: string;
  server?: string;
}

const USAGE = "stelis run <tool> --input '{...}' [--channel <id>]";

export async function run(
  toolName: string | undefined,
  options: RunOptions = {},
): Promise<void> {
  const tool = toolName?.trim();
  if (tool === undefined || tool === "") {
    throw new CliError(`Usage: ${USAGE}`);
  }
  const channelId = fromEnv(options.channel, "STELIS_CHANNEL_ID");
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (channelId === undefined || runId === undefined) {
    throw new CliError(
      "`stelis run` starts a tool from a bot session: it needs --channel <id> and --run <id>, " +
        "or STELIS_CHANNEL_ID and STELIS_RUN_ID in the environment.",
    );
  }
  const input = parseData(options.input);

  const baseUrl = await resolveBaseUrl(options.server);
  let started: BotToolResult | undefined;
  try {
    started = await request(
      baseUrl,
      `/api/channels/${encodeURIComponent(channelId)}/tools`,
      {
        method: "POST",
        body: { runId, tool, input },
      },
    );
  } catch (err) {
    if (err instanceof ApiError && err.code === "invalid_tool_input") {
      throw new CliError(
        [err.message, ...issueLines(err.details, "(whole input)")].join("\n"),
      );
    }
    throw err;
  }
  if (started === undefined) {
    throw new CliError("The server returned no tool result.");
  }

  console.log(JSON.stringify(started));
}
