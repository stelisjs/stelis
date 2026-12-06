import type { Request, Router } from "express";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../../web/errors.js";

export function sessionRoutes(router: Router, { launcher }: RouteDeps): void {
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
