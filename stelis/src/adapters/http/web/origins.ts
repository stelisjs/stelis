import { HttpError } from "./errors.js";

const ALLOWED_ORIGIN_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const UNPREFLIGHTED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const PREFLIGHT_HEADERS: Record<string, string> = {
  "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
  "access-control-allow-headers": [
    "authorization",
    "content-type",
    "mcp-protocol-version",
    "mcp-method",
    "mcp-name",
    "mcp-param-runid",
    "mcp-param-timeoutms",
  ].join(", "),
  "access-control-max-age": "600",
};

export type AllowedOrigin = (
  origin: string,
  host: string | undefined,
) => boolean;

export interface OriginAnswer {
  refused?: HttpError;
  headers: Record<string, string>;
  preflight: boolean;
}

export function allowedOrigins(listed: readonly string[] = []): AllowedOrigin {
  const origins = new Set(listed.map((origin) => new URL(origin).origin));
  return (origin, host) =>
    isLoopbackOrigin(origin) || origins.has(origin) || isSameHost(origin, host);
}

export function answerOrigin(
  allowed: AllowedOrigin,
  method: string,
  origin: string | undefined,
  host: string | undefined,
): OriginAnswer {
  if (origin === undefined) {
    return { headers: {}, preflight: false };
  }
  if (!allowed(origin, host)) {
    return UNPREFLIGHTED_METHODS.has(method)
      ? { headers: {}, preflight: false }
      : {
          refused: new HttpError(
            403,
            "foreign_origin",
            `Origin "${origin}" may not call this API. List it in \`local({ origins })\`.`,
          ),
          headers: {},
          preflight: false,
        };
  }
  const headers = {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    vary: "origin",
  };
  return method === "OPTIONS"
    ? { headers: { ...headers, ...PREFLIGHT_HEADERS }, preflight: true }
    : { headers, preflight: false };
}

function isSameHost(origin: string, host: string | undefined): boolean {
  try {
    return host !== undefined && new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return ALLOWED_ORIGIN_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}
