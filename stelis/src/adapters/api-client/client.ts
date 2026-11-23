import { reason } from "../../shared/reason.js";

export interface ApiConnection {
  url: string;
  token: string;
}

export type Query = Record<
  string,
  string | number | readonly string[] | undefined
>;

export class ApiClientError extends Error {
  readonly status: number | undefined;
  readonly body: unknown;

  constructor(
    message: string,
    options: { status?: number; body?: unknown; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ApiClientError";
    this.status = options.status;
    this.body = options.body;
  }
}

export class ApiClient {
  readonly #base: string;
  readonly #token: string;

  constructor(connection: ApiConnection) {
    this.#base = connection.url.replace(/\/+$/, "");
    this.#token = connection.token;
  }

  async request<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    options: { query?: Query; body?: unknown } = {},
  ): Promise<T> {
    const response = await this.#fetch(path, options.query, {
      method,
      headers: {
        ...this.#auth(),
        ...(options.body === undefined
          ? {}
          : { "content-type": "application/json" }),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
    return (await this.#answer(method, path, response)) as T;
  }

  async postForm<T>(path: string, form: FormData): Promise<T> {
    const response = await this.#fetch(path, undefined, {
      method: "POST",
      headers: this.#auth(),
      body: form,
    });
    return (await this.#answer("POST", path, response)) as T;
  }

  async bytes(path: string): Promise<Uint8Array> {
    const response = await this.#fetch(path, undefined, {
      headers: this.#auth(),
    });
    if (!response.ok) {
      await this.#answer("GET", path, response);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  async #answer(
    method: string,
    path: string,
    response: Response,
  ): Promise<unknown> {
    const text = await response.text();
    const body: unknown = text === "" ? undefined : parseJson(text);
    if (!response.ok) {
      const message = (body as { error?: { message?: unknown } } | undefined)
        ?.error?.message;
      throw new ApiClientError(
        `${method} ${this.#base}${path} answered ${response.status}` +
          (typeof message === "string" ? `: ${message}` : "."),
        { status: response.status, body },
      );
    }
    return body;
  }

  #auth(): Record<string, string> {
    return { authorization: `Bearer ${this.#token}` };
  }

  async #fetch(
    path: string,
    query: Query | undefined,
    init: RequestInit,
  ): Promise<Response> {
    const url = new URL(`${this.#base}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      for (const item of Array.isArray(value)
        ? value
        : value === undefined
          ? []
          : [value]) {
        url.searchParams.append(key, String(item));
      }
    }
    try {
      return await fetch(url, init);
    } catch (cause) {
      throw new ApiClientError(
        `Cannot reach the API at ${this.#base}: ${reason(cause)}`,
        {
          cause,
        },
      );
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
