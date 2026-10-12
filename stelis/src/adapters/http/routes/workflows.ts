import type { Router } from "express";
import { UnknownWorkflow } from "../../../core/runs/errors.js";
import type { RouteDeps } from "../app.js";
import { waitTimeout } from "../parse.js";

export function workflowRoutes(router: Router, { workflowRouter }: RouteDeps): void {
  router.get("/api/workflows", (_req, res) => {
    res.json({
      workflows: workflowRouter?.snapshot() ?? [],
      definitions: workflowRouter?.definitions() ?? [],
    });
  });

  router.get("/api/workflows/:id/wait", async (req, res) => {
    const workflowId = req.params.id;
    if (workflowRouter === undefined) throw new UnknownWorkflow(workflowId);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), waitTimeout(req.query.timeoutMs));
    let outcome;
    try {
      outcome = await workflowRouter.awaitInstance(workflowId, controller.signal);
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) return;
    res.json(outcome ?? { pending: true });
  });
}
