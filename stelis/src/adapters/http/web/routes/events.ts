import { z } from "zod";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import { queryEvents } from "../../../../core/eventsourcing/services/event-query.js";
import { kindsOf, many, parseQuery, single } from "../parse.js";
import { json, queryOf, type ApiRoute } from "../web-routes.js";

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

export function eventRoutes({ log }: { log: EventLog }): ApiRoute[] {
  return [
    {
      method: "GET",
      path: "/api/events",
      async handle({ url, access }) {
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
        } = parseQuery(eventsQuery, queryOf(url));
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
          reads: (await access()).reads,
        });
        return json({ events });
      },
    },
    {
      method: "GET",
      path: "/api/events/last",
      async handle({ url, access }) {
        const { type } = parseQuery(lastEventQuery, queryOf(url));
        const event = await log.readLast(type);
        const reads = (await access()).reads;
        return json({
          event: event !== undefined && reads(event) ? event : null,
        });
      },
    },
  ];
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
