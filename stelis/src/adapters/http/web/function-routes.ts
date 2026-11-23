import { z } from "zod";
import type { Envelope } from "../../../core/eventsourcing/definitions/event.js";
import {
  QueryRefused,
  QueryRejected,
} from "../../../core/eventsourcing/errors/event-errors.js";
import type { FunctionGroup } from "../../../core/runs/services/function-group.js";
import { refuseSignature } from "../../../shared/request-signature.js";

export interface FunctionRoutesOptions {
  functions: FunctionGroup;
  token: string;
  timeLimitMs: number;
}

export type ServeRequest = (request: Request) => Promise<Response>;

const optional = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((value) => value ?? undefined);

const envelope = z.object({
  id: z.string(),
  kind: z.enum(["event", "command"]),
  type: z.string(),
  payload: z.unknown(),
  causationId: optional(z.string()),
  correlationId: z.string(),
  processManagerId: optional(z.string()),
  runId: optional(z.string()),
  origin: z.string(),
  timestamp: z.coerce.date(),
  position: z.number().int(),
  streamId: z.string(),
  version: optional(z.number().int()),
});

const commandBody = z.object({ command: envelope });
const processManagerBody = z.object({ name: z.string(), trigger: envelope });
const queryBody = z.object({ type: z.string(), payload: z.unknown() });

class Refused extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function functionRoutes({
  functions,
  token,
  timeLimitMs,
}: FunctionRoutesOptions): ServeRequest {
  const route = async (request: Request): Promise<unknown> => {
    const { pathname } = new URL(request.url);
    if (!["/command", "/process-manager", "/query"].includes(pathname)) {
      throw new Refused(404, `No route for ${pathname}.`);
    }
    if (request.method !== "POST") {
      throw new Refused(405, `${pathname} takes POST.`);
    }
    const text = await request.text();
    const refusal = await refuseSignature(token, request.headers, text);
    if (refusal !== undefined) {
      throw new Refused(401, refusal);
    }
    const signal = AbortSignal.timeout(timeLimitMs);
    switch (pathname) {
      case "/command": {
        const { command } = parse(commandBody, text);
        if (command.kind !== "command") {
          throw new Refused(
            400,
            `"${command.type}" is an ${command.kind}, not a command.`,
          );
        }
        if (!functions.handles(command.type)) {
          throw new Refused(
            404,
            `Command "${command.type}" is not handled in this group.`,
          );
        }
        return functions.command(command as Envelope, signal);
      }
      case "/process-manager": {
        const { name, trigger } = parse(processManagerBody, text);
        if (!functions.runsProcessManager(name)) {
          throw new Refused(
            404,
            `Process manager "${name}" is not in this group.`,
          );
        }
        if (!functions.triggers(name, trigger as Envelope)) {
          throw new Refused(
            400,
            `"${trigger.type}" does not trigger process manager "${name}".`,
          );
        }
        return functions.processManager(name, trigger as Envelope, signal);
      }
      default: {
        const { type, payload } = parse(queryBody, text);
        if (!functions.answers(type)) {
          throw new Refused(
            404,
            `Query "${type}" is not answered in this group.`,
          );
        }
        try {
          return await functions.query(
            { kind: "query", type, payload },
            signal,
          );
        } catch (err) {
          if (err instanceof QueryRefused) {
            throw new Refused(400, err.message, err.details);
          }
          if (err instanceof QueryRejected) {
            throw new Refused(422, err.message);
          }
          throw err;
        }
      }
    }
  };

  return async (request) => {
    try {
      return Response.json(await route(request));
    } catch (err) {
      if (err instanceof Refused) {
        return Response.json(
          {
            error: err.message,
            ...(err.details === undefined ? {} : { details: err.details }),
          },
          { status: err.status },
        );
      }
      return Response.json({ error: (err as Error).message }, { status: 500 });
    }
  };
}

function parse<T extends z.ZodType>(schema: T, text: string): z.infer<T> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Refused(400, "The body is not JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Refused(
      400,
      `The body is invalid: ${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}
