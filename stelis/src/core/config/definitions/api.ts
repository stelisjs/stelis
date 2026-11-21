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

/** This process serves the API and opens the project's Postgres log itself. */
export function local(options: { db: string; port?: number }): LocalApi {
  return { kind: "local", ...options };
}

/** The project's API and log live on a central service; the process reads its app token from `STELIS_APP_TOKEN`. */
export function central(options: { url: string; app: string }): CentralApi {
  return { kind: "central", ...options };
}
