import { defineHandler } from "stelisjs";
import { ReadStepOutput } from "../commands/commands.ts";
import { readIssue } from "../utils/readIssue.ts";

const CAP = 20_000;
const CONTEXT = 2;

export default defineHandler({
  trigger: ReadStepOutput,
  handler: async ({ payload }, ctx) => {
    const issue = await readIssue(ctx, payload.issueNum);
    const step = issue.steps.find(({ stepId }) => stepId === payload.step);
    if (step === undefined) {
      throw new Error(
        `Issue #${issue.issueNum} has no step "${payload.step}": take the \`id\` of a step from \`GetIssue\`.`,
      );
    }
    let lines = (step.output ?? "").split("\n");
    if (payload.match !== undefined) {
      lines = around(lines, payload.match);
    }
    if (payload.tail !== undefined) {
      lines = lines.slice(-payload.tail);
    }
    const message = last(step.message ?? "", CAP);
    const output = last(lines.join("\n"), CAP - message.text.length);
    const cut = [
      output.cut && `The output is cut to its last ${output.cut}.`,
      message.cut && `The message is cut to its last ${message.cut}.`,
    ].filter(Boolean);
    return {
      output: output.text,
      ...(step.message === undefined ? {} : { message: message.text }),
      ...(cut.length === 0 ? {} : { cut: cut.join(" ") }),
    };
  },
});

function around(lines: string[], match: string): string[] {
  const hits = lines.flatMap((line, at) => (line.includes(match) ? [at] : []));
  const kept: string[] = [];
  let previous: number | undefined;
  lines.forEach((line, at) => {
    if (!hits.some((hit) => Math.abs(hit - at) <= CONTEXT)) {
      return;
    }
    if (previous !== undefined && at > previous + 1) {
      kept.push("--");
    }
    kept.push(line);
    previous = at;
  });
  return kept;
}

function last(text: string, room: number): { text: string; cut?: string } {
  if (text.length <= room) {
    return { text };
  }
  return {
    text: text.slice(text.length - room),
    cut: `${room} of ${text.length} characters`,
  };
}
