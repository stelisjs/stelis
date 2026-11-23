import type { Request, Router } from "express";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../../web/errors.js";

export function sessionRoutes(
  router: Router,
  { sessionTypes, launcher }: RouteDeps,
): void {
  router.get("/api/session-types", (_req, res) => {
    res.json({ sessionTypes: sessionTypes?.list() ?? [] });
  });

  router.put("/api/session-types/:id/settings", async (req, res) => {
    if (sessionTypes === undefined) {
      throw new HttpError(
        404,
        "unknown_session_type",
        "This server has no session types.",
      );
    }
    res.json(await sessionTypes.updateSettings(req.params.id, req.body));
  });

  router.post("/api/runs/:id/turn-start", async (req, res) => {
    await launched().startTurn(runId(req));
    res.json({});
  });

  router.post("/api/runs/:id/turn-end", async (req, res) => {
    await launched().endTurn(runId(req), req.body);
    res.json({});
  });

  function launched() {
    if (launcher === undefined) {
      throw new HttpError(
        404,
        "unknown_run",
        "This server starts no sessions.",
      );
    }
    return launcher;
  }
}

function runId(req: Request): string {
  return req.params.id as string;
}
