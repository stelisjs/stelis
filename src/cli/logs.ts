// `orchid logs`: what the task session working a task wrote, printed to stdout —
// read back from Postgres, so a session that ended a process ago still has one.

import { plainText } from "../logs/plain-text.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface LogsOptions {
  server?: string;
  // Strips the escape sequences, for a pipe or a file rather than a terminal.
  plain?: boolean;
}

const USAGE = "orchid logs <task-id>";

interface TaskLogs {
  chunks: string[];
}

export async function logs(taskId: string | undefined, options: LogsOptions = {}): Promise<void> {
  const id = taskId?.trim();
  if (id === undefined || id === "") throw new CliError(`Usage: ${USAGE}`);

  const baseUrl = await resolveBaseUrl(options.server);
  const body = await request<TaskLogs>(baseUrl, `/api/tasks/${encodeURIComponent(id)}/logs`);
  const output = (body?.chunks ?? []).join("");

  if (output === "") {
    // Not a failure: a task worked by a human, or by a launch entry, has no
    // session and so nothing recorded.
    console.error(`No session output recorded for task "${id}".`);
    return;
  }
  // Written rather than logged: the chunks carry their own newlines, and a
  // trailing one added here would be output the session never produced.
  process.stdout.write(options.plain ? plainText(output) : output);
}
