import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  defineHandler,
  projection,
  RunStarted,
  STEP_RUN_TYPE,
  type Envelope,
} from "stelisjs";
import {
  AddRecipe,
  EditRecipe,
  PictureIngredients,
  ScanRecipe,
  UpdatePantry,
  WorkflowStatus,
} from "../commands/commands.ts";
import { cookbookProjection } from "../events/projection.ts";

interface Activity {
  commandId: string;
  command: string;
  runId?: string;
  status: "pending" | "done" | "rejected" | "failed";
  reason?: string;
}

const COOKBOOK_COMMANDS = [
  AddRecipe,
  EditRecipe,
  ScanRecipe,
  UpdatePantry,
  PictureIngredients,
];
const isCookbookCommand = (type: string) =>
  COOKBOOK_COMMANDS.some((def) => def.name === type);

function ended(
  entry: Envelope,
): Pick<Activity, "commandId" | "status" | "reason"> | undefined {
  if (CommandHandled.is(entry)) {
    return { commandId: entry.payload.commandId, status: "done" };
  }
  if (CommandRejected.is(entry)) {
    const { commandId, reason } = entry.payload;
    return { commandId, status: "rejected", reason };
  }
  if (CommandFailed.is(entry)) {
    const { commandId, reason } = entry.payload;
    return { commandId, status: "failed", reason };
  }
  return undefined;
}

export function commandActivity(
  state: Activity[],
  entry: Envelope,
): Activity[] {
  if (entry.kind === "command" && isCookbookCommand(entry.type)) {
    return [
      ...state,
      { commandId: entry.id, command: entry.type, status: "pending" },
    ];
  }
  let update: Partial<Activity> & { commandId: string };
  if (
    RunStarted.is(entry) &&
    entry.payload.runType === STEP_RUN_TYPE &&
    typeof entry.payload.tags.commandId === "string"
  ) {
    update = {
      commandId: entry.payload.tags.commandId,
      runId: entry.payload.runId,
    };
  } else {
    const end = ended(entry);
    if (!end) {
      return state;
    }
    update = end;
  }
  return state.map((item) =>
    item.commandId === update.commandId ? { ...item, ...update } : item,
  );
}

export const workflowStatus = defineHandler({
  trigger: WorkflowStatus,
  handler: async (request, { getState }) => {
    const state = await getState(cookbookProjection);
    const activity = projection(
      [
        ...COOKBOOK_COMMANDS,
        RunStarted,
        CommandHandled,
        CommandRejected,
        CommandFailed,
      ],
      {
        initial: (): Activity[] => [],
        reduce: (history, entry) =>
          entry.correlationId === request.correlationId
            ? commandActivity(history, entry)
            : history,
      },
    );
    const commands = await getState(activity);
    return {
      language: state.language,
      recipes: state.recipes.map(({ recipeId, revision, recipe }) => ({
        recipeId,
        revision,
        title: recipe.title,
      })),
      commands: commands.slice(-20),
    };
  },
});
