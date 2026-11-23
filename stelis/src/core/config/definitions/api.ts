export interface LocalApi {
  readonly kind: "local";
  /** A SQLite file path relative to the project root, or a Postgres URL; `.stelis/log.db` when absent. */
  readonly db?: string;
  readonly port?: number;
  /** Origins besides loopback whose pages may call the API from a browser. */
  readonly origins?: readonly string[];
}

export type ApiConfig = LocalApi;

export type ResolvedApi = LocalApi & { readonly port: number };

/** The API process opens the project's log; a Machine reaches it at `STELIS_API_URL` with `STELIS_TOKEN`. */
export function local(
  options: { db?: string; port?: number; origins?: readonly string[] } = {},
): LocalApi {
  return { kind: "local", ...options };
}
