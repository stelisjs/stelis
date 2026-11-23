import type { Access } from "../../../core/eventsourcing/services/access.js";
import { reason } from "../../../shared/reason.js";
import type { AccessOf } from "./access.js";
import {
  asHttpError,
  errorResponse,
  HttpError,
  MAX_BODY_SIZE,
} from "./errors.js";
import { answerOrigin, type AllowedOrigin } from "./origins.js";

export interface RouteCall {
  request: Request;
  url: URL;
  params: Record<string, string>;
  access: () => Promise<Access>;
}

export interface ApiRoute {
  method: "GET" | "POST";
  path: string;
  handle(call: RouteCall): Promise<Response>;
}

export interface ServeRoutesDeps {
  accessOf?: AccessOf;
  allowedOrigin?: AllowedOrigin;
  warn?: (message: string) => void;
}

export type ServeRoutes = (request: Request) => Promise<Response | undefined>;

export interface BodyLimit {
  bytes: number;
  shown: string;
}

export const JSON_BODY: BodyLimit = { bytes: 1 << 20, shown: MAX_BODY_SIZE };

const JSON_TYPE = /^application\/json\s*(;|$)/i;

export function serveRoutes(
  routes: readonly ApiRoute[],
  deps: ServeRoutesDeps,
): ServeRoutes {
  const warn = deps.warn ?? (() => {});
  return async (request) => {
    const url = new URL(request.url);
    const preflight = request.method === "OPTIONS";
    const match = matchRoute(
      routes,
      url.pathname,
      preflight ? undefined : request.method,
    );
    if (match === undefined) {
      return undefined;
    }
    const answer =
      deps.allowedOrigin === undefined
        ? { headers: {}, preflight: false }
        : answerOrigin(
            deps.allowedOrigin,
            request.method,
            request.headers.get("origin") ?? undefined,
            request.headers.get("host") ?? undefined,
          );
    if (preflight && !answer.preflight) {
      return undefined;
    }
    let response: Response;
    if (answer.refused !== undefined) {
      response = errorResponse(answer.refused);
    } else if (answer.preflight) {
      response = new Response(null, { status: 204 });
    } else {
      let access: Promise<Access> | undefined;
      const call: RouteCall = {
        request,
        url,
        params: match.params,
        access: () => {
          if (deps.accessOf === undefined) {
            return Promise.reject(new Error("These routes read no access."));
          }
          access ??= deps.accessOf({
            url: request.url,
            headers: request.headers,
          });
          return access;
        },
      };
      try {
        response = await match.route.handle(call);
      } catch (err) {
        const httpError = asHttpError(err);
        if (httpError.status >= 500) {
          warn(`${request.method} ${url.pathname} failed: ${reason(err)}`);
        }
        response = errorResponse(httpError);
      }
    }
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    for (const [name, value] of Object.entries(answer.headers)) {
      headers.set(name, value);
    }
    return new Response(response.body, { status: response.status, headers });
  };
}

export function matchesRoute(
  routes: readonly ApiRoute[],
  path: string,
): boolean {
  return matchRoute(routes, path, undefined) !== undefined;
}

export function prefixed(
  prefix: string,
  routes: readonly ApiRoute[],
): ApiRoute[] {
  return routes.map((route) => ({ ...route, path: `${prefix}${route.path}` }));
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export async function readJson(
  request: Request,
  limit: BodyLimit,
): Promise<unknown> {
  if (!JSON_TYPE.test(request.headers.get("content-type") ?? "")) {
    return undefined;
  }
  const text = await readText(request, limit);
  if (text === "") {
    return {};
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (err) {
    throw new HttpError(
      400,
      "invalid_json",
      `Request body is not valid JSON: ${reason(err)}`,
    );
  }
  if (body === null || typeof body !== "object") {
    throw new HttpError(
      400,
      "invalid_json",
      "Request body is not valid JSON: it is not an object or an array.",
    );
  }
  return body;
}

export function queryOf(url: URL): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of url.searchParams) {
    const before = query[key];
    query[key] = before === undefined ? value : [...[before].flat(), value];
  }
  return query;
}

async function readText(request: Request, limit: BodyLimit): Promise<string> {
  const tooLarge = () =>
    new HttpError(
      413,
      "body_too_large",
      `Request body exceeds ${limit.shown}.`,
    );
  if (Number(request.headers.get("content-length") ?? 0) > limit.bytes) {
    throw tooLarge();
  }
  if (request.body === null) {
    return "";
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    size += value.byteLength;
    if (size > limit.bytes) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
}

function matchRoute(
  routes: readonly ApiRoute[],
  path: string,
  method: string | undefined,
): { route: ApiRoute; params: Record<string, string> } | undefined {
  const segments = trimSlash(path).split("/");
  for (const route of routes) {
    if (method !== undefined && route.method !== method) {
      continue;
    }
    const params = matchSegments(route.path.split("/"), segments);
    if (params !== undefined) {
      return { route, params };
    }
  }
  return undefined;
}

function matchSegments(
  pattern: readonly string[],
  segments: readonly string[],
): Record<string, string> | undefined {
  if (pattern.length !== segments.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [index, part] of pattern.entries()) {
    const segment = segments[index]!;
    if (part.startsWith(":")) {
      if (segment === "") {
        return undefined;
      }
      try {
        params[part.slice(1)] = decodeURIComponent(segment);
      } catch {
        return undefined;
      }
    } else if (part !== segment) {
      return undefined;
    }
  }
  return params;
}

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}
