// Turning a command line into a task selection: the fields the caller named, the
// ones the checkout implied, and the refusal to guess when the two disagree.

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
 * git is an error rather than a silent winner, because either value could be the
 * mistake.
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
// travel as a filter beside them. The claim body nests the two sets and has no
// such overlap.
const QUERY_PARAMETERS = ["type", "strict"];

// `GET /api/tasks` takes the filters as query parameters, with `strict` naming
// which of them are strict (see `taskQuery` in src/server.ts).
export function taskQueryString(filters: TaskFilters): string {
  const collision = Object.keys(filters.strict).find((field) =>
    QUERY_PARAMETERS.includes(field),
  );
  if (collision !== undefined) {
    // Sending it anyway would overwrite the parameter it shares a name with,
    // which widens the list rather than narrowing it.
    throw new CliError(
      `\`orchid tasks\` cannot filter on a field named "${collision}". ` +
        `Select it with \`orchid claim --${collision} <value>\`, which sends filters as a body.`,
    );
  }

  const params = new URLSearchParams();
  if (filters.type !== undefined) params.set("type", filters.type);
  const strictFields = Object.keys(filters.strict);
  if (strictFields.length > 0) params.set("strict", strictFields.join(","));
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
