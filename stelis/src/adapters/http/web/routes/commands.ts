import type { Access } from "../../../../core/eventsourcing/services/access.js";
import type { CommandReceipt } from "../../../../core/eventsourcing/definitions/command.js";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import {
  externalCommand,
  sendExternal,
} from "../../../../core/eventsourcing/services/external-append.js";
import { sendAndAwait } from "../../../../core/eventsourcing/services/send-command.js";
import type { ReactionRouter } from "../../../../core/runs/services/reaction-router.js";
import { HttpError } from "../errors.js";
import {
  awaitFlag,
  DEFAULT_ORIGIN,
  EXTERNAL_ENTRY_SHAPE,
  externalEntryBody,
  parseBody,
  waitTimeout,
} from "../parse.js";
import {
  json,
  JSON_BODY,
  queryOf,
  readJson,
  type ApiRoute,
} from "../web-routes.js";

export interface CommandRoutesDeps {
  log: EventLog;
  reactions?: ReactionRouter | undefined;
}

export function commandRoutes({
  log,
  reactions,
}: CommandRoutesDeps): ApiRoute[] {
  return [
    {
      method: "POST",
      path: "/api/commands",
      async handle({ request, url, access }) {
        const body = await readJson(request, JSON_BODY);
        if (Array.isArray(body)) {
          throw new HttpError(
            400,
            "invalid_body",
            `Expected one ${EXTERNAL_ENTRY_SHAPE}, not an array.`,
          );
        }
        const query = queryOf(url);
        const awaited = awaitFlag(query["await"]);
        const timeoutMs =
          query["timeoutMs"] === undefined
            ? undefined
            : waitTimeout(query["timeoutMs"]);
        const entry = parseBody(externalEntryBody, body, EXTERNAL_ENTRY_SHAPE);
        const allowed = await access();
        refuseUnlisted(allowed, entry.type);
        if (!awaited) {
          const command = await sendExternal(log, entry, DEFAULT_ORIGIN);
          const receipt: CommandReceipt = {
            command,
            handled: reactions?.handles(command.type) ?? false,
          };
          return json(receipt);
        }
        const { command, metadata } = externalCommand(
          log,
          entry,
          DEFAULT_ORIGIN,
        );
        const signal =
          timeoutMs === undefined
            ? request.signal
            : AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
        const outcome = await sendAndAwait(
          log,
          reactions,
          command,
          metadata,
          signal,
        );
        return json(
          { ...outcome, caused: outcome.caused.filter(allowed.reads) },
          outcome.status === "pending" ? 202 : 200,
        );
      },
    },
    {
      method: "POST",
      path: "/api/commands/:type",
      async handle({ request, params, access }) {
        const type = params["type"]!;
        refuseUnlisted(await access(), type);
        const payload = (await readJson(request, JSON_BODY)) ?? {};
        return json(await sendExternal(log, { type, payload }, DEFAULT_ORIGIN));
      },
    },
    {
      method: "POST",
      path: "/api/runs/:runId/commands/:type",
      async handle({ request, params, access }) {
        const type = params["type"]!;
        refuseUnlisted(await access(), type);
        const payload = (await readJson(request, JSON_BODY)) ?? {};
        return json(
          await sendExternal(
            log,
            { type, payload, runId: params["runId"]! },
            DEFAULT_ORIGIN,
          ),
        );
      },
    },
  ];
}

function refuseUnlisted(access: Access, type: string): void {
  if (!access.allows(type)) {
    throw new HttpError(
      403,
      "forbidden",
      `This user role may not send "${type}".`,
    );
  }
}
