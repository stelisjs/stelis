import { envelope } from "../../../test/helpers/mock-web-socket.js";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

export interface SystemRequest {
  kind: "query" | "command";
  type: string;
  payload: Record<string, unknown>;
}

export function systemRequest(
  url: unknown,
  init?: RequestInit,
): SystemRequest | undefined {
  const parsed = new URL(String(url));
  const query = /^\/api\/queries\/([^/]+)$/.exec(parsed.pathname);
  if (query) {
    return {
      kind: "query",
      type: decodeURIComponent(query[1]!),
      payload: JSON.parse(parsed.searchParams.get("input") ?? "{}"),
    };
  }
  if (parsed.pathname === "/api/commands" && init?.method === "POST") {
    const { type, payload } = JSON.parse(String(init.body)) as Omit<
      SystemRequest,
      "kind"
    >;
    return { kind: "command", type, payload };
  }
  return undefined;
}

export const payloads = (
  fetch: { mock: { calls: unknown[][] } },
  type: string,
) =>
  fetch.mock.calls.flatMap(([url, init]) => {
    const request = systemRequest(url, init as RequestInit | undefined);
    return request?.type === type ? [request.payload] : [];
  });

const outcome = (fields: Record<string, unknown>) =>
  json({
    command: { ...envelope(1, "Command"), kind: "command" },
    caused: [],
    ...fields,
  });

export const done = (result: unknown = {}) =>
  outcome({ status: "done", result });

export const rejected = (reason: string) =>
  outcome({ status: "rejected", reason });
