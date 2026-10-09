import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { NoteAppended, Tick } from "../events/events.ts";

export const noteOnTick = defineWorkflow({
  name: "noteOnTick",
  trigger: Tick,
  handler: async (tick, { execute, emit }) => {
    const prompt = (
      runId: string,
    ) => `Append one line to NOTES.md describing tick ${tick.payload.n},
creating the file if it is not there yet. Keep it to one sentence.

Use the stelis MCP tools with runId ${runId}. Inspect the run with
stelis_get_run before acting. When the line is written, call stelis_success
with data {"line": "…"}. If the work cannot be done, call
stelis_fail with data {"reason": "…"}.`;

    const noted = await execute({
      command: ({ runId }) =>
        `claude --model sonnet --session-id ${runId} ${shellQuote(prompt(runId))} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,Edit,Write,mcp__stelis" --permission-mode dontAsk`,
      result: { line: z.string() },
      // The dashboard's reopen button resumes the session `command` named.
      reopen: ({ runId }) =>
        `claude --model sonnet --resume ${runId} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,Edit,Write,mcp__stelis" --permission-mode dontAsk`,
    });

    await emit(NoteAppended.create({ n: tick.payload.n, line: noted.line }));
  },
});
