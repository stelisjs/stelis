import type { Router } from "express";
import { QueryRefused } from "../../../core/eventsourcing/errors/event-errors.js";
import { accessFor } from "../access.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import { single } from "../parse.js";
import { reason } from "../../../shared/reason.js";

export function queryRoutes(router: Router, { queries }: RouteDeps): void {
  router.get("/api/queries/:name", async (req, res) => {
    if (!accessFor(res).allows(req.params.name)) {
      throw new HttpError(
        403,
        "forbidden",
        `This user role may not ask "${req.params.name}".`,
      );
    }
    if (queries === undefined) {
      throw new QueryRefused(
        "unknown_query_type",
        `Query "${req.params.name}" is not in the registry.`,
      );
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const result = await queries.query(
      {
        kind: "query",
        type: req.params.name,
        payload: inputOf(req.query.input),
      },
      controller.signal,
    );
    if (res.closed) {
      return;
    }
    res.json(result);
  });
}

function inputOf(raw: unknown): unknown {
  const text = single(raw);
  if (text === undefined) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new HttpError(
      400,
      "invalid_json",
      `Query parameter \`input\` is not valid JSON: ${reason(err)}`,
    );
  }
}
