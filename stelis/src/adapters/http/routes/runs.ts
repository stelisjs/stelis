import type { Request, Router } from "express";
import { z } from "zod";
import type { RouteDeps } from "../app.js";
import { parseBody, waitTimeout } from "../parse.js";

const completionBody = z.object({ data: z.record(z.string(), z.unknown()).optional() });

export function runRoutes(router: Router, { runService, sessions, streams }: RouteDeps): void {
  router.get("/api/runs/:id/wait", async (req, res) => {
    const requested = waitTimeout(req.query.timeoutMs);
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    let result;
    try {
      result = await runService.waitForOutcome(runIdParam(req), {
        signal: controller.signal,
        timeoutMs: requested,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      throw err;
    }

    if (result.status === "timeout") {
      res.status(204).end();
    } else {
      res.json(result);
    }
  });

  for (const kind of ["success", "fail"] as const) {
    router.post(`/api/runs/:id/${kind}`, async (req, res) => {
      const { data } = parseBody(completionBody, req.body ?? {}, "{ data? }");
      const { orphaned } = await runService.complete(runIdParam(req), kind, data ?? {});
      res.json({ orphaned });
    });
  }

  router.get("/api/terminals/stream", (_req, res) => {
    const stream = streams.open(res);
    let queued = false;
    const send = () => {
      queued = false;
      if (stream.signal.aborted) {
        return;
      }
      void stream.write(`data: ${JSON.stringify({ terminals: sessions?.snapshot() ?? [] })}\n\n`);
    };
    const unsubscribe = sessions?.onChange(() => {
      if (queued) {
        return;
      }
      queued = true;
      queueMicrotask(send);
    });
    stream.signal.addEventListener("abort", () => unsubscribe?.(), { once: true });
    send();
  });
}

function runIdParam(req: Request): string {
  return req.params.id as string;
}
