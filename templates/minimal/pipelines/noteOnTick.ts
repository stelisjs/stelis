// A pipeline reacts to events by dispatching tasks: an xstate machine plus the
// trigger that spawns one instance of it per event. Two states here — dispatch the
// note task, finish on whichever outcome comes back.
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
  // Annotating `setup` with the project's tasks is what types `tasks.appendNote`
  // against that task's input schema below.
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as Context, input: {} as Context },
      actions: {
        // The injected `tasks` dispatches inside this instance's scope, so the
        // outcome finds its way back here.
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
