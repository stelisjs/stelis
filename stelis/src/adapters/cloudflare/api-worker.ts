import type {
  DurableObjectNamespace,
  R2Bucket,
  Request as ObjectRequest,
} from "@cloudflare/workers-types";

export interface ApiEnv {
  readonly LOG: DurableObjectNamespace;
  readonly FILES?: R2Bucket;
  readonly STELIS_TOKEN?: string;
}

export interface ApiWorker {
  fetch(request: Request, env: ApiEnv): Promise<Response>;
}

export function apiWorker(firstUi: string | undefined): ApiWorker {
  return {
    async fetch(request, env) {
      if (!env.STELIS_TOKEN) {
        return Response.json(
          {
            error:
              "The Worker secret STELIS_TOKEN is not set. Set it with `wrangler secret put STELIS_TOKEN`.",
          },
          { status: 500 },
        );
      }
      if (env.FILES === undefined) {
        return Response.json(
          {
            error:
              'The Worker has no R2 bucket bound as FILES. Add `[[r2_buckets]]` with `binding = "FILES"` to wrangler.toml.',
          },
          { status: 500 },
        );
      }
      const { pathname } = new URL(request.url);
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        const log = env.LOG.get(env.LOG.idFromName("log"));
        return (await log.fetch(
          request as unknown as ObjectRequest,
        )) as unknown as Response;
      }
      if (pathname === "/" && firstUi !== undefined) {
        return Response.redirect(
          new URL(`/${firstUi}/`, request.url).href,
          302,
        );
      }
      return new Response("Not found.", { status: 404 });
    },
  };
}
