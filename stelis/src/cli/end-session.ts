import { CliError, fromEnv, request, resolveBaseUrl } from "./shared.js";

export interface EndSessionOptions {
  channel?: string;
  run?: string;
  server?: string;
}

export async function endSession(
  options: EndSessionOptions = {},
  stopHookInput = "",
): Promise<void> {
  const channelId = fromEnv(options.channel, "STELIS_CHANNEL_ID");
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (channelId === undefined || runId === undefined) {
    throw new CliError(
      "`stelis end-session` needs --channel and --run, or STELIS_CHANNEL_ID and STELIS_RUN_ID in the environment.",
    );
  }
  if (runsBackgroundAgent(stopHookInput)) {
    return;
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(
    baseUrl,
    `/api/channels/${encodeURIComponent(channelId)}/done`,
    {
      method: "POST",
      body: { runId },
    },
  );
}

function runsBackgroundAgent(stopHookInput: string): boolean {
  try {
    const input = JSON.parse(stopHookInput) as {
      background_tasks: { type: string }[];
    };
    return input.background_tasks.some((task) => task.type === "subagent");
  } catch {
    return false;
  }
}
