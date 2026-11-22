import type { NextFunction, Request, RequestHandler, Response } from "express";
import { HttpError, sendError } from "./errors.js";

const ALLOWED_ORIGIN_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const UNPREFLIGHTED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type AllowedOrigin = (
  origin: string,
  host: string | undefined,
) => boolean;

export function allowedOrigins(listed: readonly string[] = []): AllowedOrigin {
  const origins = new Set(listed.map((origin) => new URL(origin).origin));
  return (origin, host) =>
    isLoopbackOrigin(origin) || origins.has(origin) || isSameHost(origin, host);
}

export function allowOrigins(allowed: AllowedOrigin): RequestHandler {
  return (req, res, next) => answerOrigin(allowed, req, res, next);
}

function answerOrigin(
  allowed: AllowedOrigin,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const origin = req.headers.origin;
  if (origin === undefined) {
    next();
    return;
  }
  if (!allowed(origin, req.headers.host)) {
    if (UNPREFLIGHTED_METHODS.has(req.method)) {
      next();
      return;
    }
    sendError(
      res,
      new HttpError(
        403,
        "foreign_origin",
        `Origin "${origin}" may not call this API. List it in \`local({ origins })\`.`,
      ),
    );
    return;
  }
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("access-control-allow-credentials", "true");
  res.setHeader("vary", "origin");

  if (req.method === "OPTIONS") {
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    res.setHeader(
      "access-control-allow-headers",
      [
        "authorization",
        "content-type",
        "mcp-protocol-version",
        "mcp-method",
        "mcp-name",
        "mcp-param-runid",
        "mcp-param-timeoutms",
      ].join(", "),
    );
    res.setHeader("access-control-max-age", "600");
    res.status(204).end();
    return;
  }
  next();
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
