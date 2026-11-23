import { Readable } from "node:stream";
import type {
  Request as ExpressRequest,
  RequestHandler,
  Response as ExpressResponse,
} from "express";
import { incomingHeaders } from "./incoming.js";
import {
  matchesRoute,
  type ApiRoute,
  type ServeRoutes,
} from "../web/web-routes.js";

export function webBridge(
  routes: readonly ApiRoute[],
  serve: ServeRoutes,
): RequestHandler {
  return (req, res, next) => {
    if (!matchesRoute(routes, req.path)) {
      next();
      return;
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    serve(webRequest(req, controller.signal))
      .then(async (response) => {
        if (response === undefined) {
          next();
          return;
        }
        await writeResponse(res, response);
      })
      .catch(next);
  };
}

function webRequest(req: ExpressRequest, signal: AbortSignal): Request {
  const url = `http://${req.headers.host ?? "localhost"}${req.url}`;
  const bodyless = req.method === "GET" || req.method === "HEAD";
  return new Request(url, {
    method: req.method,
    headers: incomingHeaders(req.headers),
    signal,
    ...(bodyless
      ? {}
      : {
          body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
          duplex: "half" as const,
        }),
  });
}

async function writeResponse(
  res: ExpressResponse,
  response: Response,
): Promise<void> {
  const body = Buffer.from(await response.arrayBuffer());
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.status(response.status);
  response.headers.forEach((value, name) => {
    res.setHeader(name, value);
  });
  res.end(body);
}
