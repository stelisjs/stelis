import { json, type ApiRoute } from "../web-routes.js";

export function healthRoutes(version?: string): ApiRoute[] {
  return [
    {
      method: "GET",
      path: "/api/health",
      handle: async () =>
        json({ ok: true, ...(version === undefined ? {} : { version }) }),
    },
  ];
}
