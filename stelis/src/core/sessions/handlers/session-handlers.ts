import {
  defineHandler,
  defineRunHandler,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import { ReadSessionTitle, RunAgentSession } from "../../system/commands/stelis-commands.js";
import { SessionTitled } from "../../system/events/stelis-events.js";
import type { SessionLauncher } from "../services/session-launcher.js";

/** Runs a session through its launcher, any number at once. */
export function runAgentSessionHandler(
  launcher: Pick<SessionLauncher, "run" | "sessionMachine">,
): HandlerDef {
  return defineRunHandler({
    trigger: RunAgentSession,
    concurrency: { limit: Infinity },
    machine: ({ payload: { resume } }) =>
      resume === undefined ? undefined : launcher.sessionMachine(resume),
    handler: async ({ payload }, ctx) => ({ ...(await launcher.run(ctx, payload)) }),
  });
}

/** Records the title Claude Code gave a session's run whenever it changes. */
export function readSessionTitleHandler(
  launcher: Pick<SessionLauncher, "readTitle" | "runMachine">,
): HandlerDef {
  return defineHandler({
    trigger: ReadSessionTitle,
    concurrency: { limit: 1, key: ({ payload }) => payload.runId },
    runsOn: "machine",
    machine: ({ payload: { runId } }) => launcher.runMachine(runId),
    handler: async ({ payload: { runId } }, { emit }) => {
      const read = await launcher.readTitle(runId);
      if (read === undefined) {
        return {};
      }
      const { sessionId, title, changed } = read;
      if (changed) {
        await emit(SessionTitled.create({ runId, sessionId, title }));
      }
      return { title };
    },
  });
}
