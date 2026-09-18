// What every `stelis` subcommand needs: how a command reaches the server, how a
// failure is reported, and the exit codes a script or human reads.

import { readFileSync } from "node:fs";
import { trimTrailingSlash } from "../client/http.js";
import { resolveStelisUrl } from "../client/stelis-api.js";

// The version of stelis that is running: what `--version` prints, and what a
// scaffolded project depends on.
export const stelisVersion: string = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

// Exit codes the script and operator commands share. `FAILURE` covers everything a
// caller cannot act on differently; a command that needs its own code adds it
// here so no two commands disagree about what a number means.
export const EXIT_FAILURE = 1;
// A claim that matched nothing. Its own code because a polling worker loop reads
// it as "nothing to do yet", which a server it cannot reach is not.
export const EXIT_NO_PENDING_TASK = 2;

// A failure whose message is already written for a human: printed as-is, with no
// stack trace. Anything else reaching the top level is a bug and is shown in full.
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = EXIT_FAILURE) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

// Where the script and operator commands send their requests: the `--server` flag, then
// `STELIS_URL`, then the port the project's own config serves on, then the
// default. Resolving the config last-but-one means running a command inside a
// project directory needs no flag at all.
export async function resolveBaseUrl(
  flag: string | undefined,
  cwd = process.cwd(),
): Promise<string> {
  if (flag !== undefined) return trimTrailingSlash(flag);
  return await resolveStelisUrl(cwd);
}

// The error envelope every non-2xx response from the server carries (see
// `sendError` in `src/server/server.ts`).
interface ErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

// A failure the server described: its code is kept so a command can branch on
// one (a claim that matched nothing is not the same as a bad request), and its
// details carry what a caller has to act on, the zod issues behind a rejected
// completion above all.
export class ApiError extends CliError {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RequestOptions {
  method?: string;
  // JSON, unless it is a `FormData`, which fetch encodes and types itself.
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * One request against the server, with the two failures a CLI has to explain
 * rather than dump: the server not being up, and an error response. Resolves with
 * the parsed body, or undefined for a 204.
 */
export async function request<T>(
  baseUrl: string,
  path: string,
  options: RequestOptions = {},
): Promise<T | undefined> {
  const { method = "GET", body, signal } = options;
  // Serialised outside the try: a body that cannot be encoded is a bug in the
  // caller, not the server being unreachable.
  const payload = body === undefined || body instanceof FormData ? body : JSON.stringify(body);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      signal,
      // A `FormData` is left to fetch, which types it with the boundary it chose.
      headers: typeof payload === "string" ? { "content-type": "application/json" } : undefined,
      body: payload,
    });
  } catch (err) {
    // An abort is the caller's own doing, a command that gave up waiting, and
    // saying the server is down would be the opposite of what happened.
    if ((err as Error | undefined)?.name === "AbortError") throw err;
    throw new CliError(
      `Cannot reach the Stelis server at ${baseUrl}. Is \`stelis start\` running? ` +
        `Point elsewhere with --server or STELIS_URL.`,
    );
  }

  if (response.status === 204) return undefined;

  const parsed = (await response.json().catch(() => undefined)) as T | ErrorBody | undefined;
  if (!response.ok) {
    const { code, message, details } = (parsed as ErrorBody | undefined)?.error ?? {};
    throw new ApiError(
      response.status,
      code ?? "unknown",
      message ?? `Request failed with status ${response.status}.`,
      details,
    );
  }
  return parsed as T;
}

// Prints `err` the way a CLI should and exits. A `CliError` carries its own
// wording and code; anything else is unexpected and keeps its stack.
export function exitWithError(err: unknown): never {
  if (err instanceof CliError) {
    console.error(err.message);
    process.exit(err.exitCode);
  }
  console.error(err);
  process.exit(EXIT_FAILURE);
}

// The zod issues behind a rejection, one field per line. `rootLabel` names the
// whole value for an issue that carries no path.
export function issueLines(details: unknown, rootLabel: string): string[] {
  if (!Array.isArray(details)) return [];
  return details.map((issue) => {
    const { path, message } = issue as { path?: unknown[]; message?: string };
    const field = Array.isArray(path) && path.length > 0 ? path.join(".") : rootLabel;
    return `  ${field}: ${message ?? "invalid"}`;
  });
}

// A flag, else the environment variable behind it; blank counts as unset.
export function fromEnv(flag: string | undefined, name: string): string | undefined {
  const value = flag ?? process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}
