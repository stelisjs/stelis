import {
  defineHandler,
  projection,
  RunStarted,
  WorkflowFailed,
  WorkflowSucceeded,
  WORKFLOW_STEP_RUN_TYPE,
  type Envelope,
} from "stelisjs";
import { WorkflowStatus } from "../commands/commands.ts";
import { cookbookProjection } from "../events/projection.ts";

interface Activity {
  workflowId: string;
  name: string;
  runId?: string;
  status: "unfinished" | "succeeded" | "failed";
  reason?: string;
}
const isCookbookWorkflow = (name: string) =>
  ["addRecipe", "editRecipe", "scanRecipe", "updatePantry", "pictureIngredients"].includes(name);

export function workflowActivity(state: Activity[], event: Envelope): Activity[] {
  let update: Activity;
  if (
    RunStarted.is(event) &&
    event.payload.runType === WORKFLOW_STEP_RUN_TYPE &&
    event.workflowId &&
    typeof event.payload.tags.workflow === "string" &&
    isCookbookWorkflow(event.payload.tags.workflow)
  ) {
    update = {
      workflowId: event.workflowId,
      name: event.payload.tags.workflow,
      runId: event.payload.runId,
      status: "unfinished",
    };
  } else if (WorkflowFailed.is(event) && isCookbookWorkflow(event.payload.name)) {
    update = {
      workflowId: event.payload.workflowId,
      name: event.payload.name,
      status: "failed",
      reason: event.payload.reason,
    };
  } else if (WorkflowSucceeded.is(event) && isCookbookWorkflow(event.payload.name)) {
    update = {
      workflowId: event.payload.workflowId,
      name: event.payload.name,
      status: "succeeded",
    };
  } else return state;
  const previous = state.find((item) => item.workflowId === update.workflowId);
  return previous
    ? state.map((item) => (item === previous ? { ...item, ...update } : item))
    : [...state, update];
}

export const workflowStatus = defineHandler({
  trigger: WorkflowStatus,
  handler: async (request, { getState }) => {
    const state = await getState(cookbookProjection);
    const activity = projection([RunStarted, WorkflowFailed, WorkflowSucceeded], {
      initial: (): Activity[] => [],
      reduce: (history, event) =>
        event.correlationId === request.correlationId ? workflowActivity(history, event) : history,
    });
    const workflows = await getState(activity);
    return {
      language: state.language,
      recipes: state.recipes.map(({ recipeId, revision, recipe }) => ({
        recipeId,
        revision,
        title: recipe.title,
      })),
      workflows: workflows.slice(-20),
    };
  },
});
