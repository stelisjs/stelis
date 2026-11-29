import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface ActivityOptions {
  channel?: string;
  run?: string;
  clear?: boolean;
  server?: string;
}

const USAGE = 'stelis activity [--channel <id>] [--clear] "text"';

export async function activity(
  text: string | undefined,
  options: ActivityOptions = {},
): Promise<void> {
  const channelId = fromEnv(options.channel, "STELIS_CHANNEL_ID");
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (channelId === undefined || runId === undefined) {
    throw new CliError(
      `\`stelis activity\` reports for a session: --channel and --run, or STELIS_CHANNEL_ID and STELIS_RUN_ID in the environment. Usage: ${USAGE}`,
    );
  }
  let status: string | undefined;
  if (options.clear === true) {
    if (text !== undefined) {
      throw new CliError(`--clear takes no text. Usage: ${USAGE}`);
    }
  } else if (text === undefined || text.trim() === "") {
    throw new CliError(`Nothing to show. Usage: ${USAGE}`);
  } else {
    status = text.trim();
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(
    baseUrl,
    `/api/channels/${encodeURIComponent(channelId)}/activity`,
    {
      method: "POST",
      body: { runId, ...(status === undefined ? {} : { text: status }) },
    },
  );
}
