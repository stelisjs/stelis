import { reason } from "../../shared/reason.js";

export interface CentralConnection {
  url: string;
  app: string;
  token: string;
}

export type Query = Record<string, string | number | readonly string[] | undefined>;

export class CentralApiError extends Error {
  readonly status: number | undefined;
  readonly body: unknown;

  constructor(message: string, options: { status?: number; body?: unknown; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "CentralApiError";
    this.status = options.status;
    this.body = options.body;
  }
}

const RECONNECT_MS = 1_000;

export interface Follow {
  opened?(): void;
  message(data: string): void;
}

export class CentralHttp {
  readonly #base: string;
  readonly #token: string;
  readonly #warn: (message: string) => void;

  constructor(connection: CentralConnection, warn: (message: string) => void = () => {}) {
    this.#base = `${connection.url.replace(/\/+$/, "")}/apps/${encodeURIComponent(connection.app)}`;
    this.#token = connection.token;
    this.#warn = warn;
  }

  async request<T>(
    method: "GET" | "POST",
    path: string,
    options: { query?: Query; body?: unknown } = {},
  ): Promise<T> {
    const response = await this.#fetch(path, options.query, {
      method,
      headers: {
        ...this.#auth(),
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    const body: unknown = text === "" ? undefined : parseJson(text);
    if (!response.ok) {
      const message = (body as { error?: unknown } | undefined)?.error;
      throw new CentralApiError(
        `${method} ${path} on the central API answered ${response.status}` +
          (typeof message === "string" ? `: ${message}` : "."),
        { status: response.status, body },
      );
    }
    return body as T;
  }

  follow(path: string, handlers: Follow): () => void {
    let stopped = false;
    let failing = false;
    let controller: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = async (): Promise<void> => {
      controller = new AbortController();
      try {
        const response = await this.#fetch(path, undefined, {
          headers: { ...this.#auth(), accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || response.body === null) {
          await response.body?.cancel();
          throw new CentralApiError(`GET ${path} on the central API answered ${response.status}.`, {
            status: response.status,
          });
        }
        failing = false;
        handlers.opened?.();
        for await (const data of serverSentEvents(response.body)) {
          handlers.message(data);
        }
      } catch (err) {
        if (!stopped && !failing) {
          failing = true;
          this.#warn(`Following ${path} on the central API failed, retrying: ${reason(err)}`);
        }
      }
      if (!stopped) {
        retry = setTimeout(() => void connect(), RECONNECT_MS);
      }
    };
    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      controller?.abort();
    };
  }

  #auth(): Record<string, string> {
    return { authorization: `Bearer ${this.#token}` };
  }

  async #fetch(path: string, query: Query | undefined, init: RequestInit): Promise<Response> {
    const url = new URL(`${this.#base}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        url.searchParams.append(key, String(item));
      }
    }
    try {
      return await fetch(url, init);
    } catch (cause) {
      if (init.signal?.aborted) {
        throw cause;
      }
      throw new CentralApiError(`Cannot reach the central API at ${this.#base}: ${reason(cause)}`, {
        cause,
      });
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function* serverSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    buffer += decoder.decode(value, { stream: true }).replaceAll("\r\n", "\n");
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(line.startsWith("data: ") ? 6 : 5));
      if (data.length > 0) {
        yield data.join("\n");
      }
    }
  }
}
