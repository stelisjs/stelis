import type { NextFunction, Request, Response } from "express";
import { HttpError, sendError } from "./errors.js";

const ALLOWED_ORIGIN_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const UNPREFLIGHTED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function allowLoopbackOrigins(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin === undefined) {
    next();
    return;
  }
  if (!isLoopbackOrigin(origin)) {
    if (UNPREFLIGHTED_METHODS.has(req.method)) {
      next();
      return;
    }
    sendError(
      res,
      new HttpError(403, "foreign_origin", `Origin "${origin}" is not a loopback origin.`),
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
        "last-event-id",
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

export function isLoopbackOrigin(origin: string): boolean {
  try {
    return ALLOWED_ORIGIN_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}
