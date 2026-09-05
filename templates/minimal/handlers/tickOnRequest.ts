import { defineHandler } from "stelisjs";
import { RequestTick } from "../commands/commands.ts";
import { Tick } from "../events/events.ts";

// The UI asks; the number comes from the log, read after the previous request's
// emit, so two clicks never number the same tick.
export const tickOnRequest = defineHandler({
  trigger: RequestTick,
  handler: async (_request, { fold, emit }) => {
    const last = await fold((n: number, e) => (Tick.is(e) ? e.payload.n : n), 0, {
      types: [Tick],
    });
    await emit(Tick.create({ n: last + 1 }));
  },
});
