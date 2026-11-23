import type { StepExecutor } from "../core/runs/definitions/reaction.js";

export const noSteps: StepExecutor = {
  run: () =>
    Promise.reject(
      new Error(
        "This process runs no group with a handler from defineRunHandler.",
      ),
    ),
  kill: () => Promise.resolve(),
};
