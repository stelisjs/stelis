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
  if (runId === undefined) {
    throw new CliError(
      "`stelis end-session` needs --run, or STELIS_RUN_ID in the environment.",
    );
  }
  if (runsBackgroundAgent(stopHookInput)) {
    return;
  }
  const baseUrl = await resolveBaseUrl(options.server);
  if (channelId === undefined) {
    await request(baseUrl, `/api/runs/${encodeURIComponent(runId)}/turn-end`, {
      method: "POST",
      body: hookInput(stopHookInput),
    });
    return;
  }
  await request(
    baseUrl,
    `/api/channels/${encodeURIComponent(channelId)}/done`,
    {
      method: "POST",
      body: { runId },
    },
  );
}

export async function startTurn(
  options: EndSessionOptions = {},
): Promise<void> {
  const runId = fromEnv(options.run, "STELIS_RUN_ID");
  if (
    runId === undefined ||
    fromEnv(options.channel, "STELIS_CHANNEL_ID") !== undefined
  ) {
    return;
  }
  const baseUrl = await resolveBaseUrl(options.server);
  await request(baseUrl, `/api/runs/${encodeURIComponent(runId)}/turn-start`, {
    method: "POST",
    body: {},
  });
}

function hookInput(stopHookInput: string): Record<string, unknown> {
  try {
    const input: unknown = JSON.parse(stopHookInput);
    return typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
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
