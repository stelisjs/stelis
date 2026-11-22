import type { RunLogReads } from "../ports/run-log.js";
import {
  defineHandler,
  type HandlerDef,
  type QueryHandlerDef,
} from "../definitions/reaction.js";
import type { ReactionRouter } from "../services/reaction-router.js";
import type { Machines } from "../services/machines.js";
import type { RunService } from "../services/run-service.js";
import {
  ListInFlightCommands,
  ListMachines,
  ListProcessManagers,
  ListRuns,
  ReadLogEntries,
  ReadRun,
  ReadRunLogs,
} from "../../system/commands/stelis-commands.js";

export interface RunHandlerDeps {
  runs: RunService;
  runLogs?: RunLogReads;
  reactions: () => Pick<
    ReactionRouter,
    "snapshot" | "definitions" | "inFlight"
  >;
  machines?: Pick<Machines, "list">;
}

export function runHandlers({
  runs,
  runLogs,
  reactions,
  machines,
}: RunHandlerDeps): (HandlerDef | QueryHandlerDef)[] {
  return [
    defineHandler({
      trigger: ListRuns,
      handler: async ({ payload: { type } }) => ({ runs: runs.list(type) }),
    }),
    defineHandler({
      trigger: ReadRun,
      handler: async ({ payload: { runId } }) => ({ run: runs.get(runId) }),
    }),
    defineHandler({
      trigger: ReadRunLogs,
      handler: async ({ payload: { runId } }) => ({
        chunks: (await runLogs?.read(runId)) ?? [],
      }),
    }),
    defineHandler({
      trigger: ReadLogEntries,
      handler: async ({ payload }) => ({
        ...((await runLogs?.entries?.(payload)) ?? {
          entries: [],
          hasMore: false,
        }),
        available: runLogs?.entries !== undefined,
      }),
    }),
    defineHandler({
      trigger: ListProcessManagers,
      handler: async () => ({
        processManagers: reactions().snapshot(),
        definitions: reactions().definitions(),
      }),
    }),
    defineHandler({
      trigger: ListInFlightCommands,
      handler: async () => ({ commands: reactions().inFlight() }),
    }),
    defineHandler({
      trigger: ListMachines,
      handler: async () => ({ machines: machines?.list() ?? [] }),
    }),
  ];
}
