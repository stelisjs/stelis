import {
  defineHandler,
  defineRunHandler,
  stelisHost,
  type HandlerContext,
  type StelisHost,
} from "../../runs/definitions/reaction.js";
import {
  ReadSessionTitle,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import { SessionTitled } from "../../system/events/stelis-events.js";
import { latestSessionRun } from "../services/session-launcher.js";

function sessions(ctx: HandlerContext): NonNullable<StelisHost["sessions"]> {
  const { sessions } = stelisHost(ctx);
  if (sessions === undefined) {
    throw new Error("This process launches no sessions.");
  }
  return sessions;
}

/** Runs a session through the process's launcher, any number at once. */
export const runAgentSessionHandler = defineRunHandler({
  trigger: RunAgentSession,
  concurrency: { limit: Infinity },
  machine: ({ payload: { resume } }, { runs }) =>
    resume === undefined
      ? undefined
      : latestSessionRun(runs.list(), resume)?.machine,
  handler: async ({ payload }, ctx) => ({
    ...(await sessions(ctx).run(ctx, payload)),
  }),
});

/** Records the title Claude Code gave a session's run whenever it changes. */
export const readSessionTitleHandler = defineHandler({
  trigger: ReadSessionTitle,
  concurrency: { limit: 1, key: ({ payload }) => payload.runId },
  machine: ({ payload: { runId } }, { runs }) => runs.find(runId)?.machine,
  handler: async ({ payload: { runId } }, ctx) => {
    const read = await sessions(ctx).readTitle(runId);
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
