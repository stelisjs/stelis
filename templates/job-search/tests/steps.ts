import type { steps, TestStep } from "stelisjs/testing";

export type Script = Parameters<typeof steps>[0];

export const passing =
  (...failing: [command: RegExp, output: string][]): Script =>
  (step: TestStep) => {
    const fails = failing.find(([command]) => command.test(step.command));
    return fails === undefined
      ? { exitCode: 0, output: "" }
      : { exitCode: 1, output: fails[1] };
  };
