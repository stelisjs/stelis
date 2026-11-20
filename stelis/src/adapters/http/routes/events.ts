import type { Router } from "express";
import { z } from "zod";
import { queryEvents } from "../../../core/events/event-query.js";
import { SSE_CAUGHT_UP, SSE_SNAPSHOT } from "../../../shared/sse.js";
import type { RouteDeps } from "../app.js";
import { fromQuery, kindsOf, many, parseQuery, position, single } from "../parse.js";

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

export function eventRoutes(router: Router, { log, streams, snapshots }: RouteDeps): void {
  router.get("/api/events", async (req, res) => {
    const { from, types, kinds, limit, correlationId, causationId, streamId, origin, ...rest } =
      parseQuery(eventsQuery, req.query);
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
    });
    res.json({ events });
  });

  router.get("/api/events/last", async (req, res) => {
    const { type } = parseQuery(lastEventQuery, req.query);
    res.json({ event: (await log.readLast(type)) ?? null });
  });

  router.get("/api/events/stream", async (req, res) => {
    const resumed = fromQuery(req.query.from) ?? position(req.header("last-event-id"));
    const kinds = kindsOf(req.query.kinds);
    const ui = single(req.query.snapshot);
    const start =
      resumed === undefined &&
      snapshots !== undefined &&
      ui !== undefined &&
      Object.hasOwn(snapshots.data, ui)
        ? { position: snapshots.position, data: snapshots.data[ui] }
        : undefined;
    const fromPosition = start?.position ?? resumed ?? 0;
    const stream = streams.open(res);
    try {
      if (start !== undefined) {
        await stream.write(
          `id: ${start.position}\nevent: ${SSE_SNAPSHOT}\ndata: ${start.data}\n\n`,
        );
      }
      for await (const event of log.readThenLive({
        fromPosition,
        kinds,
        signal: stream.signal,
        onCaughtUp: () => res.write(`event: ${SSE_CAUGHT_UP}\ndata: {}\n\n`),
      })) {
        await stream.write(`id: ${event.position}\ndata: ${JSON.stringify(event)}\n\n`);
      }
    } finally {
      stream.end();
    }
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
