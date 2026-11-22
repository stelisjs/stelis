import { existsSync } from "node:fs";
import { defineHandler } from "stelisjs";
import { RecordTurnChanges } from "../../commands/commands.ts";
import { TurnChangesRecorded } from "../../events/events.ts";
import { changesBetween, snapshot } from "../../git/git.ts";
import { issueList } from "../../projections/issueListProjection.ts";

async function changesSince(
  worktree: string | undefined,
  start: string | undefined,
) {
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
  trigger: RecordTurnChanges,
  handler: async ({ payload: { runId } }, { emit, getState }) => {
    const found = (await getState(issueList)).findTurn(runId);
    const changes = await changesSince(
      found?.issue.worktree,
      found?.turn.snapshot,
    );
    if (changes !== undefined) {
      await emit(TurnChangesRecorded.create({ runId, changes }));
    }
  },
});
