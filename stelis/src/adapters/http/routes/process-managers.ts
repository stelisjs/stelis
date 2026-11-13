import type { Router } from "express";
import { UnknownProcessManager } from "../../../core/runs/errors.js";
import type { RouteDeps } from "../app.js";
import { waitTimeout } from "../parse.js";

export function processManagerRoutes(router: Router, { reactions }: RouteDeps): void {
  router.get("/api/process-managers", (_req, res) => {
    res.json({
      processManagers: reactions?.snapshot() ?? [],
      definitions: reactions?.definitions() ?? [],
    });
  });

  router.get("/api/process-managers/:id/wait", async (req, res) => {
    const processManagerId = req.params.id;
    if (reactions === undefined) {
      throw new UnknownProcessManager(processManagerId);
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), waitTimeout(req.query.timeoutMs));
    let outcome;
    try {
      outcome = await reactions.awaitInstance(processManagerId, controller.signal);
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) {
      return;
    }
    res.json(outcome ?? { pending: true });
  });
}
