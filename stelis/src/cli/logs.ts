import { plainText } from "../shared/plain-text.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface LogsOptions {
  server?: string;
  plain?: boolean;
}

const USAGE = "stelis logs <run-id>";

interface RunLogs {
  chunks: string[];
}

export async function logs(runId: string | undefined, options: LogsOptions = {}): Promise<void> {
  const id = runId?.trim();
  if (id === undefined || id === "") {
    throw new CliError(`Usage: ${USAGE}`);
  }

  const baseUrl = await resolveBaseUrl(options.server);
  const body = await request<RunLogs>(baseUrl, `/api/runs/${encodeURIComponent(id)}/logs`);
  const output = (body?.chunks ?? []).join("");

  if (output === "") {
    console.error(`No run output recorded for run "${id}".`);
    return;
  }
  process.stdout.write(options.plain ? plainText(output) : output);
}
