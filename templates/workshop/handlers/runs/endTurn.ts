import { existsSync } from "node:fs";
import { defineHandler } from "stelisjs";
import { EndTurn } from "../../commands/commands.ts";
import { TurnEnded } from "../../events/events.ts";
import { changesBetween, snapshot } from "../../git/git.ts";
import { issues } from "../../projections/issuesProjection.ts";

async function changesSince(worktree: string | undefined, start: string | undefined) {
  if (!worktree || !start || !existsSync(worktree)) {
    return undefined;
  }
  try {
    return await changesBetween(worktree, start, await snapshot(worktree));
  } catch {
    return undefined;
  }
}

export default defineHandler({
  trigger: EndTurn,
  handler: async ({ payload, runId }, { emit, getState }) => {
    const found = runId === undefined ? undefined : (await getState(issues)).findTurn(runId);
    const changes = await changesSince(found?.issue.worktree, found?.turn.snapshot);
    await emit(
      TurnEnded.create({
        sessionId: payload.session_id,
        message: payload.last_assistant_message,
        runId,
        changes,
      }),
    );
  },
});
