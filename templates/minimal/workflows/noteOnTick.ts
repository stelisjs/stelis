import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { NoteAppended, Tick } from "../events/events.ts";

// `maxConcurrent: 1`, so a minute tick never spawns a second agent while the
// last one is still writing.
export const noteOnTick = defineWorkflow({
  name: "noteOnTick",
  trigger: Tick,
  maxConcurrent: 1,
  handler: async (tick, { execute, emit }) => {
    const prompt = (
      taskId: string,
    ) => `Append one line to NOTES.md describing tick ${tick.payload.n},
creating the file if it is not there yet. Keep it to one sentence.

Use the stelis MCP tools with taskId ${taskId}. Inspect the task with
stelis_get_task before acting. When the line is written, call stelis_success
with data {"line": "…"}. If something is a human's call to make, call
stelis_ask, save its askId, and call stelis_wait with that askId until it is
answered. Continue with data.answers. If the work cannot be done, call
stelis_fail with data {"reason": "…"}.`;

    const noted = await execute({
      command: ({ taskId }) =>
        `claude --model sonnet --session-id ${taskId} ${shellQuote(prompt(taskId))} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,Edit,Write,mcp__stelis" --permission-mode dontAsk`,
      result: { line: z.string() },
      // The dashboard's reopen button resumes the session `command` named.
      reopen: ({ taskId }) =>
        `claude --model sonnet --resume ${taskId} ` +
        `--mcp-config .mcp.json --strict-mcp-config ` +
        `--allowedTools "Read,Edit,Write,mcp__stelis" --permission-mode dontAsk`,
    });

    await emit(NoteAppended.create({ n: tick.payload.n, line: noted.line }));
  },
});
