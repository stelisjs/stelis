import {
  defineHandler,
  TaskDispatched,
  WorkflowFailed,
  WorkflowSucceeded,
  WORKFLOW_STEP_TASK_TYPE,
  type Envelope,
} from "stelisjs";
import { WorkflowStatus } from "../commands/commands.ts";
import { cookbook, initial } from "../events/projection.ts";

interface Activity {
  workflowId: string;
  name: string;
  taskId?: string;
  status: "unfinished" | "succeeded" | "failed";
  reason?: string;
  result?: Record<string, unknown>;
}
const isCookbookWorkflow = (name: string) =>
  [
    "addRecipe",
    "editRecipe",
    "scanRecipe",
    "updatePantry",
    "changeTemplate",
    "pictureIngredients",
  ].includes(name);

// Unfinished is deliberately not "running": only stelis_wait knows whether an
// instance is still live or was abandoned by a restart. The task ID exposes Asks.
export function workflowActivity(state: Activity[], event: Envelope): Activity[] {
  let update: Activity;
  if (
    TaskDispatched.is(event) &&
    event.payload.taskType === WORKFLOW_STEP_TASK_TYPE &&
    event.workflowId &&
    typeof event.payload.input.workflow === "string" &&
    isCookbookWorkflow(event.payload.input.workflow)
  ) {
    update = {
      workflowId: event.workflowId,
      name: event.payload.input.workflow,
      taskId: event.payload.taskId,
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
      result: event.payload.result,
    };
  } else return state;
  const previous = state.find((item) => item.workflowId === update.workflowId);
  return previous
    ? state.map((item) => (item === previous ? { ...item, ...update } : item))
    : [...state, update];
}

export const workflowStatus = defineHandler({
  trigger: WorkflowStatus,
  handler: async (request, { fold }) => {
    const state = await fold(cookbook, initial);
    const workflows = await fold(
      (history: Activity[], event) =>
        event.correlationId === request.correlationId ? workflowActivity(history, event) : history,
      [],
    );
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
