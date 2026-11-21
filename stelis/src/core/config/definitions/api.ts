export interface LocalApi {
  readonly kind: "local";
  /** Postgres connection URL of the project's log. */
  readonly db: string;
  readonly port?: number;
}

export interface CentralApi {
  readonly kind: "central";
  readonly url: string;
  readonly app: string;
}

export type ApiConfig = LocalApi | CentralApi;

export type ResolvedApi = (LocalApi & { readonly port: number }) | CentralApi;

/** The API process opens the project's Postgres log; a Machine reaches it at `STELIS_API_URL` with `STELIS_TOKEN`. */
export function local(options: { db: string; port?: number }): LocalApi {
  return { kind: "local", ...options };
}

/** The project's API and log live on a central service; the process reads its app token from `STELIS_APP_TOKEN`. */
export function central(options: { url: string; app: string }): CentralApi {
  return { kind: "central", ...options };
}
