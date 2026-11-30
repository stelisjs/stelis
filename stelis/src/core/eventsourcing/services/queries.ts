import { z } from "zod";
import { reason } from "../../../shared/reason.js";
import { QueryRefused, QueryRejected } from "../errors/event-errors.js";
import {
  isQueryHandler,
  type HandlerDef,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import type { PendingQuery, QueryRegistry } from "../definitions/command.js";
import type { GetState } from "../definitions/projection.js";
import type { ReadModelReader } from "../definitions/read-model.js";
import { UnknownReadModel } from "../errors/read-model-errors.js";

export interface QueriesOptions {
  queries: QueryRegistry;
  handlers: readonly (HandlerDef | QueryHandlerDef)[];
  getState: GetState;
  readModel?: ReadModelReader;
  warn?(message: string): void;
}

/** Answers queries through their handlers; nothing here touches the log. */
export class Queries {
  readonly #queries: QueryRegistry;
  readonly #handlers = new Map<string, QueryHandlerDef>();
  readonly #getState: GetState;
  readonly #readModel: ReadModelReader;
  readonly #warn: (message: string) => void;

  constructor(options: QueriesOptions) {
    this.#queries = options.queries;
    this.#getState = options.getState;
    this.#readModel =
      options.readModel ?? (() => Promise.reject(new UnknownReadModel()));
    this.#warn = options.warn ?? (() => {});
    for (const def of options.handlers) {
      if (!isQueryHandler(def)) {
        continue;
      }
      if (this.#handlers.has(def.trigger.name)) {
        throw new Error(`Query "${def.trigger.name}" has two handlers.`);
      }
      this.#handlers.set(def.trigger.name, def);
    }
  }

  /**
   * Parses the query's input and resolves with what its handler returns, once
   * that parses as the query's result. A throw or an invalid result rejects
   * with {@link QueryRejected}.
   */
  async query<Result>(
    { type: name, payload }: PendingQuery<unknown, Result>,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<Result> {
    const def = this.#queries.get(name);
    const handler = this.#handlers.get(name);
    if (def === undefined || handler === undefined) {
      throw new QueryRefused(
        "unknown_query_type",
        `Query "${name}" is not in the registry.`,
      );
    }
    const parsed = def.schema.safeParse(payload);
    if (!parsed.success) {
      throw new QueryRefused(
        "invalid_payload",
        `Invalid input for query "${name}".`,
        parsed.error.issues,
      );
    }
    const asked: PendingQuery = {
      kind: "query",
      type: name,
      payload: parsed.data,
    };
    let returned: unknown;
    try {
      returned = await abortable(
        handler.handler(asked, {
          getState: this.#getState,
          readModel: this.#readModel,
          signal,
        }),
        signal,
      );
    } catch (err) {
      const why = reason(err);
      this.#warn(`Handler for query "${name}" failed: ${why}`);
      throw new QueryRejected(name, why);
    }
    const result = (def.result ?? z.record(z.string(), z.unknown())).safeParse(
      returned,
    );
    if (!result.success) {
      const why = `Handler for query "${name}" returned no valid result: ${z.prettifyError(result.error)}`;
      this.#warn(why);
      throw new QueryRejected(name, why);
    }
    return result.data as Result;
  }
}

function abortable<T>(answer: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason as Error);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", onAbort, { once: true });
    answer
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}
