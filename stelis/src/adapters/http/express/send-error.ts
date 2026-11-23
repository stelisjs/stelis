import type { Response } from "express";
import type { HttpError } from "../web/errors.js";

export function sendError(res: Response, err: HttpError): void {
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }
  res.status(err.status).json({
    error: { code: err.code, message: err.message, details: err.details },
  });
}
