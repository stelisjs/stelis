import { definePipeline, type PipelineSetup } from "event-orchid";
import { Tick } from "../events/events.ts";
import * as tasks from "../tasks/tasks.ts";

interface Context {
  n: number;
}

export const noteOnTick = definePipeline({
  name: "noteOnTick",
  trigger: Tick,
  input: (tick) => ({ n: tick.payload.n }),
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as Context, input: {} as Context },
      actions: {
        dispatchNote: ({ context, tasks }) => tasks.appendNote({ n: context.n }),
      },
    }).createMachine({
      id: "noteOnTick",
      context: ({ input }) => input,
      initial: "noting",
      states: {
        noting: {
          entry: "dispatchNote",
          on: { NoteAppended: "done", NoteFailed: "done" },
        },
        done: { type: "final" },
      },
    }),
});
