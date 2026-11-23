import type { RequestHandler } from "express";
import { answerOrigin, type AllowedOrigin } from "../web/origins.js";
import { sendError } from "./send-error.js";

export function allowOrigins(allowed: AllowedOrigin): RequestHandler {
  return (req, res, next) => {
    const answer = answerOrigin(
      allowed,
      req.method,
      req.headers.origin,
      req.headers.host,
    );
    if (answer.refused !== undefined) {
      sendError(res, answer.refused);
      return;
    }
    for (const [name, value] of Object.entries(answer.headers)) {
      res.setHeader(name, value);
    }
    if (answer.preflight) {
      res.status(204).end();
      return;
    }
    next();
  };
}
