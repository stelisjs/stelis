import { AsyncLocalStorage } from "node:async_hooks";
import { provideAsyncContext } from "../../core/eventsourcing/services/send-scope.js";

export interface WorkerEnv {
  readonly STELIS_APP_TOKEN?: string;
}

export interface Worker {
  fetch(request: Request, env: WorkerEnv): Promise<Response>;
}

export const WORKER_TIME_LIMIT_MS = 30_000;

export function worker(
  open: (token: string) => (request: Request) => Promise<Response>,
): Worker {
  provideAsyncContext(new AsyncLocalStorage());
  let served:
    | { token: string; serve: (request: Request) => Promise<Response> }
    | undefined;
  return {
    async fetch(request, env) {
      const token = env.STELIS_APP_TOKEN;
      if (!token) {
        return Response.json(
          {
            error:
              "The Worker secret STELIS_APP_TOKEN is not set. Set it with `wrangler secret put STELIS_APP_TOKEN`.",
          },
          { status: 500 },
        );
      }
      if (served?.token !== token) {
        served = { token, serve: open(token) };
      }
      return served.serve(request);
    },
  };
}
