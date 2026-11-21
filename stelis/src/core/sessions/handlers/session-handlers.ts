import { defineHandler, defineRunHandler, stelisHost } from "../../runs/definitions/reaction.js";
import { ReadSessionTitle, RunAgentSession } from "../../system/commands/stelis-commands.js";
import { SessionTitled } from "../../system/events/stelis-events.js";
import { latestSessionRun } from "../services/session-launcher.js";

/** Runs a session through the process's launcher, any number at once. */
export const runAgentSessionHandler = defineRunHandler({
  trigger: RunAgentSession,
  concurrency: { limit: Infinity },
  machine: ({ payload: { resume } }, { runs }) =>
    resume === undefined ? undefined : latestSessionRun(runs.list(), resume)?.machine,
  handler: async ({ payload }, ctx) => ({ ...(await stelisHost(ctx).sessions.run(ctx, payload)) }),
});

/** Records the title Claude Code gave a session's run whenever it changes. */
export const readSessionTitleHandler = defineHandler({
  trigger: ReadSessionTitle,
  concurrency: { limit: 1, key: ({ payload }) => payload.runId },
  machine: ({ payload: { runId } }, { runs }) => runs.find(runId)?.machine,
  handler: async ({ payload: { runId } }, ctx) => {
    const read = await stelisHost(ctx).sessions.readTitle(runId);
    if (read === undefined) {
      return {};
    }
    const { sessionId, title, changed } = read;
    if (changed) {
      await ctx.emit(SessionTitled.create({ runId, sessionId, title }));
    }
    return { title };
  },
});
