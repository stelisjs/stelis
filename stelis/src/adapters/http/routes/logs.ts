import type { Router } from "express";
import { z } from "zod";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";

const logCursor = z
  .string()
  .regex(/^[0-9]+$/, { abort: true })
  .refine((value) => BigInt(value) <= 9223372036854775807n);

const logEntriesQuery = z
  .object({
    before: logCursor.optional(),
    after: logCursor.optional(),
    run: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .refine((value) => value.before === undefined || value.after === undefined);

export function logRoutes(router: Router, { runLogs }: RouteDeps): void {
  router.get("/api/logs/entries", async (req, res) => {
    const parsed = logEntriesQuery.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "invalid_log_query",
        "Use one bigint cursor, before or after, and optional run IDs.",
      );
    }
    const { before, after, run } = parsed.data;
    const page = await runLogs?.entries?.({
      before,
      after,
      runIds: typeof run === "string" ? [run] : run,
    });
    res.json({
      ...(page ?? { entries: [], hasMore: false }),
      available: runLogs?.entries !== undefined,
    });
  });
}
