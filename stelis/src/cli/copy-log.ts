import { copyLog as copy, LogCopyFailed } from "../platforms/node/copy-log.js";
import { redactUrl } from "../platforms/node/stores.js";
import { PostgresUnreachable } from "../platforms/node/start.js";
import { CliError } from "./shared.js";
import { explained } from "./start.js";

export interface CopyLogOptions {
  from?: string;
  to?: string;
}

export async function copyLog(
  options: CopyLogOptions,
  cwd = process.cwd(),
): Promise<void> {
  if (options.from === undefined || options.to === undefined) {
    throw new CliError("copy-log needs both --from <db> and --to <db>.");
  }
  let report;
  try {
    report = await copy(options.from, options.to, cwd);
  } catch (err) {
    if (err instanceof LogCopyFailed) {
      throw new CliError(err.message);
    }
    if (err instanceof PostgresUnreachable) {
      throw new CliError(
        `Cannot connect to Postgres at ${redactUrl(err.url)}.`,
      );
    }
    throw explained(err);
  }
  console.log(
    `Copied ${count(report.entries, "entry", "entries")} and ${count(report.runLogs, "run log", "run logs")}.`,
  );
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
