import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface SayOptions {
  done?: boolean;
  channel?: string;
  run?: string;
  server?: string;
}

const USAGE = 'stelis say [--done] [--channel <id>] "text"';

export async function say(
  text: string | undefined,
  options: SayOptions = {},
): Promise<void> {
  const channelId = fromEnv(options.channel, "STELIS_CHANNEL_ID");
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (channelId === undefined) {
    throw new CliError(
      `\`stelis say\` needs the channel: --channel <id>, or STELIS_CHANNEL_ID in the environment. Usage: ${USAGE}`,
    );
  }
  if (runId === undefined) {
    throw new CliError(
      `\`stelis say\` speaks for a session: --run <id>, or STELIS_RUN_ID in the environment.`,
    );
  }
  if (text === undefined) {
    throw new CliError(`Nothing to say. Usage: ${USAGE}`);
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(baseUrl, `/api/channels/${encodeURIComponent(channelId)}/say`, {
    method: "POST",
    body: { runId, content: text, ...(options.done ? { done: true } : {}) },
  });
}
