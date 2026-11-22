import type { Router } from "express";
import { z } from "zod";
import { queryEvents } from "../../../core/eventsourcing/services/event-query.js";
import { accessFor } from "../access.js";
import type { RouteDeps } from "../app.js";
import { kindsOf, many, parseQuery, single } from "../parse.js";

const positionParam = z.string().regex(/^\d+$/).transform(Number);
const limitParam = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number);

const eventsQuery = z
  .object({
    from: positionParam.optional(),
    limit: limitParam.optional(),
    types: z.union([z.string(), z.array(z.string())]).optional(),
    kinds: z.union([z.string(), z.array(z.string())]).optional(),
    correlationId: z.union([z.string(), z.array(z.string())]).optional(),
    causationId: z.union([z.string(), z.array(z.string())]).optional(),
    streamId: z.union([z.string(), z.array(z.string())]).optional(),
    origin: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .catchall(z.unknown());

const lastEventQuery = z.object({ type: z.string().min(1) }).strict();

export function eventRoutes(router: Router, { log }: RouteDeps): void {
  router.get("/api/events", async (req, res) => {
    const {
      from,
      types,
      kinds,
      limit,
      correlationId,
      causationId,
      streamId,
      origin,
      ...rest
    } = parseQuery(eventsQuery, req.query);
    const events = await queryEvents(log, {
      from,
      limit,
      types: many(types),
      kinds: kindsOf(kinds),
      correlationId: single(correlationId),
      causationId: single(causationId),
      streamId: single(streamId),
      origin: single(origin),
      payload: payloadFilters(rest),
      reads: accessFor(res).reads,
    });
    res.json({ events });
  });

  router.get("/api/events/last", async (req, res) => {
    const { type } = parseQuery(lastEventQuery, req.query);
    const event = await log.readLast(type);
    res.json({
      event: event !== undefined && accessFor(res).reads(event) ? event : null,
    });
  });
}

function payloadFilters(raw: Record<string, unknown>): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const [field, rawValue] of Object.entries(raw)) {
    const value = single(rawValue);
    if (value !== undefined) {
      filters[field] = value;
    }
  }
  return filters;
}
