import type { StepLine } from "../core/runs/projections/step-line.js";

export interface StepLineLabels {
  stepRunning: string;
  stepRan: string;
  stepFailed: string;
  stepSession: string;
  stepUnnamedSession: string;
}

export const stepLineLabels: StepLineLabels = {
  stepRunning: "Running {step}",
  stepRan: "Ran {step}",
  stepFailed: "Failed: {error}",
  stepSession: "the {session} session",
  stepUnnamedSession: "a session",
};

export interface StepLineView {
  /** The `status` of the `TraceLine`. */
  status?: "running" | "error";
  title: string;
  /** The whole first line of a failed step's reason, which the title truncates. */
  error?: string;
  /** What the line opens to; a muted row comes from `node_modules`. */
  output: { text: string; muted: boolean }[];
}

const rows = (lines: string[]) =>
  lines.map((text) => ({ text, muted: text.includes("node_modules") }));

/** The title, status and detail of the trace line that shows `line`. */
export function stepLineView(
  line: StepLine,
  labels: StepLineLabels = stepLineLabels,
): StepLineView {
  const lines = line.output === undefined ? [] : line.output.split("\n");
  if (line.status === "failed") {
    const [error = "", ...output] = lines;
    return {
      status: "error",
      title: labels.stepFailed.replace("{error}", () => error),
      error,
      output: rows(output),
    };
  }
  const { name } = line;
  const session =
    name === undefined
      ? labels.stepUnnamedSession
      : labels.stepSession.replace("{session}", () => name);
  const step = line.kind === "command" ? (name ?? "") : session;
  return line.status === "running"
    ? {
        status: "running",
        title: labels.stepRunning.replace("{step}", () => step),
        output: [],
      }
    : {
        title: labels.stepRan.replace("{step}", () => step),
        output: rows(lines),
      };
}
