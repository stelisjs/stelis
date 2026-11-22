import type {
  PendingCommand,
  PendingQuery,
} from "../core/eventsourcing/definitions/command.js";
import type { StelisClient } from "./client.js";

export async function sendForResult<Result>(
  client: StelisClient,
  pending: PendingCommand<unknown, string, Result>,
): Promise<Result> {
  const outcome = await client.send(pending as PendingCommand);
  if (outcome.status !== "done") {
    throw new Error(outcome.reason ?? `${pending.type} is ${outcome.status}.`);
  }
  return (outcome.result ?? {}) as Result;
}

export async function ask<Answer>(
  client: StelisClient,
  pending: PendingQuery,
): Promise<Answer> {
  return (await client.query(pending)) as Answer;
}
