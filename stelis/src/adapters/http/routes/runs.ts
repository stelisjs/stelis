import type { Request, Router } from "express";
import { z } from "zod";
import type { ReopenRefusal } from "../../../core/runs/terminals.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import { parseBody, single, waitTimeout } from "../parse.js";

const completionBody = z.object({ data: z.record(z.string(), z.unknown()).optional() });

export function runRoutes(
  router: Router,
  { runService, runLogs, sessions, reopens, streams }: RouteDeps,
): void {
  router.get("/api/runs", (req, res) => {
    res.json({ runs: runService.list(single(req.query.type)) });
  });

  router.get("/api/runs/:id", (req, res) => {
    res.json({ run: runService.get(runIdParam(req)) });
  });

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

  router.get("/api/runs/:id/logs", async (req, res) => {
    res.json({ chunks: (await runLogs?.read(runIdParam(req))) ?? [] });
  });

  router.post("/api/runs/:id/reopen", (req, res) => {
    const refusal = reopens === undefined ? "not-declared" : reopens.reopen(runIdParam(req));
    if (refusal !== undefined) {
      throw refusedReopen(refusal);
    }
    res.status(201).json({});
  });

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

function refusedReopen(refusal: ReopenRefusal): HttpError {
  switch (refusal) {
    case "unknown-run":
      return new HttpError(404, "unknown_run", "No run with this run id.");
    case "not-declared":
      return new HttpError(404, "not_reopenable", 'No "reopen" command is held for this run.');
    case "not-finished":
      return new HttpError(
        409,
        "run_not_finished",
        "The run has not reached an outcome; reopen is for finished runs.",
      );
    case "already-open":
      return new HttpError(409, "terminal_open", "This run's terminal is already open.");
    case "unavailable":
      return new HttpError(503, "shutting_down", "The step host is shutting down.");
  }
}
