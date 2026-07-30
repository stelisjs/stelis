// Turning a command line into a task selection: the fields the caller named and
// the ones the checkout implied.

import type { GitContext } from "./git-context.js";
import { CliError } from "./shared.js";

// Filters as the server takes them (`TaskQuery`): a `strict` field must be
// declared on the task's input with the value given, while a `lenient` one only
// must not contradict it — so a task type that declares no `repo` at all still
// matches an inferred one.
export interface TaskFilters {
  type?: string;
  strict: Record<string, string>;
  lenient: Record<string, string>;
}

export interface FilterOptions {
  type?: string;
  gitContext?: GitContext;
}

/**
 * The filters a `--<field> <value>` command line selects with: what the caller
 * typed, then what git adds where the caller said nothing. A flag contradicting
 * git throws, since either value could be the mistake.
 */
export function taskFilters(
  flags: ReadonlyMap<string, string>,
  options: FilterOptions = {},
): TaskFilters {
  const strict = Object.fromEntries(flags);
  const lenient: Record<string, string> = {};

  for (const [field, inferred] of Object.entries(options.gitContext ?? {})) {
    if (inferred === undefined) continue;
    const explicit = strict[field];
    if (explicit === undefined) {
      lenient[field] = inferred;
    } else if (explicit !== inferred) {
      throw new CliError(
        `--${field} "${explicit}" conflicts with the checkout here, where ${field} is "${inferred}". ` +
          `Drop the flag to take git's value, or pass --no-git-context to ignore it.`,
      );
    }
  }

  return { type: options.type, strict, lenient };
}

// Parameters `GET /api/tasks` reads as its own, so a field of these names cannot
// travel as a filter beside them. `type` is not among them: commander takes
// `--type` before a field filter could be spelled with that name.
const QUERY_PARAMETERS = ["strict"];

// `GET /api/tasks` takes the filters as query parameters, with a repeated
// `strict` naming which of them are strict (see `taskQuery` in
// src/server/server.ts).
export function taskQueryString(filters: TaskFilters): string {
  const collision = Object.keys(filters.strict).find((field) =>
    QUERY_PARAMETERS.includes(field),
  );
  if (collision !== undefined) {
    throw new CliError(
      `\`orchid tasks\` cannot filter on a field named "${collision}". ` +
        `Select it with \`orchid claim --${collision} <value>\`, which sends filters as a body.`,
    );
  }

  const params = new URLSearchParams();
  if (filters.type !== undefined) params.set("type", filters.type);
  // One parameter per strict field rather than one delimited value: a field name
  // is the project's own and may contain whatever a delimiter would split on.
  for (const field of Object.keys(filters.strict)) params.append("strict", field);
  for (const [field, value] of Object.entries({ ...filters.lenient, ...filters.strict })) {
    params.set(field, value);
  }
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

// The body of `POST /api/tasks/claim`, where selection and the claim are one
// atomic request.
export function claimBody(taskId: string | undefined, filters: TaskFilters) {
  return {
    taskId,
    type: filters.type,
    filters: { strict: filters.strict, lenient: filters.lenient },
  };
}
