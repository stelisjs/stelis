import type { Router } from "express";
import { UnknownProcessManager } from "../../../../core/runs/errors/run-errors.js";
import type { RouteDeps } from "../app.js";
import { waitTimeout } from "../../web/parse.js";

export function processManagerRoutes(
  router: Router,
  { reactions }: RouteDeps,
): void {
  router.get("/api/process-managers/:id/wait", async (req, res) => {
    const processManagerId = req.params.id;
    if (reactions === undefined) {
      throw new UnknownProcessManager(processManagerId);
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(
      () => controller.abort(),
      waitTimeout(req.query.timeoutMs),
    );
    let outcome;
    try {
      outcome = await reactions.awaitInstance(
        processManagerId,
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) {
      return;
    }
    res.json(outcome ?? { pending: true });
  });
}
