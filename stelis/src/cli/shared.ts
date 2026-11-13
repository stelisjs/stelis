import { readFileSync } from "node:fs";
import { trimTrailingSlash } from "../client/http.js";
import { resolveStelisUrl } from "./stelis-url.js";

export const stelisVersion: string = (
  JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

export const EXIT_FAILURE = 1;

export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = EXIT_FAILURE) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

export async function resolveBaseUrl(
  flag: string | undefined,
  cwd = process.cwd(),
): Promise<string> {
  if (flag !== undefined) {
    return trimTrailingSlash(flag);
  }
  return await resolveStelisUrl(cwd);
}

interface ErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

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
  body?: unknown;
  signal?: AbortSignal;
}

export async function request<T>(
  baseUrl: string,
  path: string,
  options: RequestOptions = {},
): Promise<T | undefined> {
  const { method = "GET", body, signal } = options;
  const payload = body === undefined || body instanceof FormData ? body : JSON.stringify(body);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      signal,
      headers: typeof payload === "string" ? { "content-type": "application/json" } : undefined,
      body: payload,
    });
  } catch (err) {
    const callerAborted = (err as Error | undefined)?.name === "AbortError";
    if (callerAborted) {
      throw err;
    }
    throw new CliError(
      `Cannot reach the Stelis server at ${baseUrl}. Is \`stelis start\` running? ` +
        `Point elsewhere with --server or STELIS_URL.`,
    );
  }

  if (response.status === 204) {
    return undefined;
  }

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

export function exitWithError(err: unknown): never {
  if (err instanceof CliError) {
    console.error(err.message);
    process.exit(err.exitCode);
  }
  console.error(err);
  process.exit(EXIT_FAILURE);
}

export function issueLines(details: unknown, rootLabel: string): string[] {
  if (!Array.isArray(details)) {
    return [];
  }
  return details.map((issue) => {
    const { path, message } = issue as { path?: unknown[]; message?: string };
    const field = Array.isArray(path) && path.length > 0 ? path.join(".") : rootLabel;
    return `  ${field}: ${message ?? "invalid"}`;
  });
}

export function fromEnv(flag: string | undefined, name: string): string | undefined {
  const value = flag ?? process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}
