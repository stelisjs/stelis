// `stelis success` and `stelis fail`: the two ways a session finishes a run,
// and the rejected data it is expected to correct and send again.

import { ApiError, CliError, issueLines, request, resolveBaseUrl } from "./shared.js";

export interface CompleteOptions {
  run?: string;
  // The outcome fields, as a JSON object.
  data?: string;
  server?: string;
}

export type Completion = "success" | "fail";

// A completion the outcome event's schema rejected. The run is untouched, so
// the issues are what the caller needs to try again.
const REJECTED = "invalid_completion_data";

export async function complete(kind: Completion, options: CompleteOptions = {}): Promise<void> {
  const runId = options.run?.trim();
  if (runId === undefined || runId === "") {
    throw new CliError(`Usage: stelis ${kind} --run <id> [--data '{"…": "…"}']`);
  }
  const data = parseData(options.data);

  const baseUrl = await resolveBaseUrl(options.server);

  let result: { orphaned?: boolean } | undefined;
  try {
    result = await request(baseUrl, `/api/runs/${encodeURIComponent(runId)}/${kind}`, {
      method: "POST",
      body: { data },
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === REJECTED) {
      throw new CliError([err.message, ...issueLines(err.details, "(whole payload)")].join("\n"));
    }
    throw err;
  }

  console.log(`${runId} ${kind === "success" ? "succeeded" : "failed"}`);
  if (result?.orphaned === true) {
    console.log(
      "orphaned outcome: the workflow instance that started this run is no longer " +
        "live, so a human should re-trigger it. The work itself is recorded.",
    );
  }
}

// The `--data` object. An outcome is a set of fields merged over the run's
// input, so anything but an object is a mistake the server would only report
// less clearly.
export function parseData(json: string | undefined): Record<string, unknown> {
  if (json === undefined) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new CliError(`--data is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError(`--data must be a JSON object of outcome fields, not ${describe(parsed)}.`);
  }
  return parsed as Record<string, unknown>;
}

function describe(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "an array" : `a ${typeof value}`;
}
