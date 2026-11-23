import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { AccessRequest } from "../web/access.js";

export function incomingRequest(req: IncomingMessage): AccessRequest {
  return { url: requestUrl(req).href, headers: incomingHeaders(req.headers) };
}

export function incomingHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
  }
  return headers;
}

function requestUrl(req: IncomingMessage): URL {
  try {
    return new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  } catch {
    return new URL(req.url ?? "/", "http://localhost");
  }
}
