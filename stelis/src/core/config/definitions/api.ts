export interface LocalApi {
  readonly kind: "local";
  /** A SQLite file path relative to the project root, or a Postgres URL; `.stelis/log.db` when absent. */
  readonly db?: string;
  readonly port?: number;
  /** Origins besides loopback whose pages may call the API from a browser. */
  readonly origins?: readonly string[];
}

export interface CentralApi {
  readonly kind: "central";
  readonly url: string;
  readonly app: string;
  /** The origins of the pages that may call the central API from a browser. */
  readonly origins?: readonly string[];
}

export type ApiConfig = LocalApi | CentralApi;

export type ResolvedApi = (LocalApi & { readonly port: number }) | CentralApi;

/** The API process opens the project's log; a Machine reaches it at `STELIS_API_URL` with `STELIS_TOKEN`. */
export function local(
  options: { db?: string; port?: number; origins?: readonly string[] } = {},
): LocalApi {
  return { kind: "local", ...options };
}

/** The project's API and log live on a central service; the process reads its app token from `STELIS_APP_TOKEN`. */
export function central(options: {
  url: string;
  app: string;
  origins?: readonly string[];
}): CentralApi {
  return { kind: "central", ...options };
}

export function centralAppUrl({
  url,
  app,
}: Pick<CentralApi, "url" | "app">): string {
  return `${url.replace(/\/+$/, "")}/apps/${encodeURIComponent(app)}`;
}
