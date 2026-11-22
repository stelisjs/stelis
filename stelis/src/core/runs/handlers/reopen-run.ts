import { ReopenRun } from "../../system/commands/stelis-commands.js";
import { defineHandler, stelisHost } from "../definitions/reaction.js";
import type { ReopenRefusal } from "../services/terminals.js";

/** Reopens a finished run's terminal on the process that ran it. */
export const reopenRunHandler = defineHandler({
  trigger: ReopenRun,
  machine: ({ payload: { runId } }, { runs }) => runs.find(runId)?.machine,
  handler: async ({ payload: { runId } }, ctx) => {
    const { reopens } = stelisHost(ctx);
    const refusal =
      reopens === undefined ? "not-declared" : reopens.reopen(runId);
    if (refusal !== undefined) {
      throw new Error(REOPEN_REFUSALS[refusal]);
    }
    return {};
  },
});

const REOPEN_REFUSALS: Record<ReopenRefusal, string> = {
  "unknown-run": "No run with this run id.",
  "not-declared": 'No "reopen" command is held for this run.',
  "not-finished":
    "The run has not reached an outcome; reopen is for finished runs.",
  "already-open": "This run's terminal is already open.",
  unavailable: "The step host is shutting down.",
};
