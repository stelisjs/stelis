import { app, dispatch, type steps, type TestStep } from "stelisjs/testing";
import { GetIssue } from "../commands/commands.ts";

export type Script = Parameters<typeof steps>[0];

const pending = () => new Promise<Record<string, unknown>>(() => {});

export const exiting =
  (command: RegExp, exitCode: number, output = ""): Script =>
  (step: TestStep) =>
    command.test(step.command) ? { exitCode, output } : pending();

export const inSessions =
  (act: (step: TestStep) => Promise<unknown>): Script =>
  (step: TestStep) => {
    if (step.handler === "stelis.RunAgentSession") {
      setTimeout(() => void act(step));
    }
    return pending();
  };

const said = ({ command }: TestStep) => {
  const answer = /Say "([^"]+)"/.exec(command)?.[1] ?? "Done.";
  const resumed = /--resume '?([\w-]+)/.exec(command)?.[1];
  return resumed === undefined ? answer : `${answer} In ${resumed}.`;
};

export const passing = (
  ...failing: [command: RegExp, output: string][]
): Script => {
  const failed = new Set<RegExp>();
  return (step: TestStep) => {
    if (step.handler === "stelis.RunAgentSession") {
      setTimeout(() => void app().endTurn(step.runId, said(step)));
      return pending();
    }
    const fails = failing.find(
      ([command]) => command.test(step.command) && !failed.has(command),
    );
    if (fails === undefined) {
      return { exitCode: 0, output: "" };
    }
    failed.add(fails[0]);
    return { exitCode: 1, output: fails[1] };
  };
};

export const lintOutput = Array.from({ length: 10_000 }, (_, at) =>
  at === 5_000 || at === 7_000
    ? "error  unused import"
    : `ok ${String(at).padStart(6, "0")}`,
).join("\n");

export const lintStepOf = async (issueNum: number) => {
  const { steps } = await dispatch(GetIssue, { issueNum });
  return steps.find(({ stage }) => stage === "Lint")!.id;
};

const counted = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

export const linting = (lint: {
  errors: string[];
  warnings: string[];
}): Script => {
  const others = passing();
  return (step: TestStep) => {
    if (!/vp check/.test(step.command)) {
      return others(step);
    }
    const printed = step.command.includes("--quiet") ? [] : lint.warnings;
    const summary = `Found ${counted(lint.warnings.length, "warning")} and ${counted(lint.errors.length, "error")}.`;
    return {
      exitCode: lint.errors.length > 0 ? 1 : 0,
      output: [...printed, ...lint.errors, summary].join("\n\n"),
    };
  };
};
