import type { Router } from "express";
import { z } from "zod";
import { queryEvents } from "../../../core/events/event-query.js";
import { emitExternal, emitExternalBatch } from "../../../core/events/external-append.js";
import { SSE_CAUGHT_UP } from "../../../shared/sse.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";
import {
  DEFAULT_ORIGIN,
  EXTERNAL_ENTRY_SHAPE,
  externalEntryBody,
  fromQuery,
  kindsOf,
  many,
  parseBody,
  parseQuery,
  position,
  single,
} from "../parse.js";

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

export function eventRoutes(router: Router, { log, streams }: RouteDeps): void {
  router.post("/api/events", async (req, res) => {
    if (req.headers.origin !== undefined) {
      throw new HttpError(
        403,
        "emit_from_browser",
        "UIs send commands, not events: use `send()` or `POST /api/commands`, " +
          "and let the command's handler emit.",
      );
    }
    const body: unknown = req.body;
    res.json(
      Array.isArray(body)
        ? await emitExternalBatch(
            log,
            parseBody(z.array(externalEntryBody), body, `an array of ${EXTERNAL_ENTRY_SHAPE}`),
            DEFAULT_ORIGIN,
          )
        : await emitExternal(
            log,
            parseBody(externalEntryBody, body, EXTERNAL_ENTRY_SHAPE),
            DEFAULT_ORIGIN,
          ),
    );
  });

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
    const fromPosition = fromQuery(req.query.from) ?? position(req.header("last-event-id")) ?? 0;
    const kinds = kindsOf(req.query.kinds);
    const stream = streams.open(res);
    try {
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
    if (value !== undefined) filters[field] = value;
  }
  return filters;
}
