import type { Router } from "express";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../../web/errors.js";

export function pluginRoutes(
  router: Router,
  { pluginSettings }: RouteDeps,
): void {
  router.post("/api/plugins/:name/settings", async (req, res) => {
    if (!pluginSettings) {
      throw new HttpError(404, "unknown_plugin", "No plugins are configured.");
    }
    res.json(await pluginSettings.save(String(req.params.name), req.body));
  });
}
