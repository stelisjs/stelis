import { QueryRefused } from "../../../../core/eventsourcing/errors/event-errors.js";
import type { Queries } from "../../../../core/eventsourcing/services/queries.js";
import { HttpError } from "../errors.js";
import { reason } from "../../../../shared/reason.js";
import { json, type ApiRoute } from "../web-routes.js";

export function queryRoutes({
  queries,
}: {
  queries?: Queries | undefined;
}): ApiRoute[] {
  return [
    {
      method: "GET",
      path: "/api/queries/:name",
      async handle({ request, url, params, access }) {
        const name = params["name"]!;
        if (!(await access()).allows(name)) {
          throw new HttpError(
            403,
            "forbidden",
            `This user role may not ask "${name}".`,
          );
        }
        if (queries === undefined) {
          throw new QueryRefused(
            "unknown_query_type",
            `Query "${name}" is not in the registry.`,
          );
        }
        const result = await queries.query(
          {
            kind: "query",
            type: name,
            payload: inputOf(url.searchParams.getAll("input").at(-1)),
          },
          request.signal,
        );
        return json(result);
      },
    },
  ];
}

function inputOf(text: string | undefined): unknown {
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
