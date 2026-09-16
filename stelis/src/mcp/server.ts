import { AsyncLocalStorage } from "node:async_hooks";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Request, Response } from "express";
import { afterResponse } from "../server/after-response.js";
import { createStelisMcpServer, type StelisMcpToolsOptions } from "./tools.js";

export type StelisMcpEndpointOptions = Omit<StelisMcpToolsOptions, "session" | "deferDone">;

export interface StelisMcpEndpoint {
  handle(req: Request, res: Response): Promise<void>;
  close(): Promise<void>;
}

export function createStelisMcpEndpoint(options: StelisMcpEndpointOptions): StelisMcpEndpoint {
  const warn = options.warn ?? (() => {});
  const responses = new AsyncLocalStorage<Response>();
  const handler = createMcpHandler(
    ({ requestInfo }) => {
      const response = responses.getStore();
      return createStelisMcpServer({
        ...options,
        deferDone: response ? (finish) => afterResponse(response, finish) : undefined,
        session: {
          taskId: requestInfo?.headers.get("X-Stelis-Task-Id")?.trim() || undefined,
          chatId: requestInfo?.headers.get("X-Stelis-Chat-Id")?.trim() || undefined,
        },
      });
    },
    {
      legacy: "reject",
      responseMode: "auto",
      onerror: (error) => warn(`MCP request failed: ${error.message}`),
    },
  );
  const nodeHandler = toNodeHandler(handler, {
    onerror: (error) => warn(`MCP HTTP adapter failed: ${error.message}`),
  });

  return {
    handle: (req, res) => responses.run(res, () => nodeHandler(req, res, parsedJsonBody(req.body))),
    close: handler.close,
  };
}

// The route's bounded raw parser has already consumed application/json bodies.
// Give the adapter their parsed value, while leaving other media types untouched
// so the SDK can reject them itself. A malformed body remains undefined and the
// adapter reports the same JSON-RPC parse error it would report from the stream.
function parsedJsonBody(body: unknown): unknown {
  if (!Buffer.isBuffer(body)) return body;
  if (body.length === 0) return undefined;
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
}
