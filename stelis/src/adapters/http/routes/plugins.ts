import type { Router } from "express";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";

export function pluginRoutes(router: Router, { pluginSettings, pluginOptions }: RouteDeps): void {
  router.get("/api/plugins", async (_req, res) => {
    res.json({ plugins: (await pluginSettings?.list()) ?? [] });
  });

  router.get("/api/plugins/:name/options/:source", async (req, res) => {
    if (!pluginOptions) {
      throw new HttpError(404, "unknown_field_options", "No lookup providers are configured.");
    }
    res.json(await pluginOptions.get(String(req.params.name), String(req.params.source)));
  });

  router.post("/api/plugins/:name/settings", async (req, res) => {
    if (!pluginSettings) {
      throw new HttpError(404, "unknown_plugin", "No plugins are configured.");
    }
    res.json(await pluginSettings.save(String(req.params.name), req.body));
  });
}
