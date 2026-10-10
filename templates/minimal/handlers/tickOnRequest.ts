import { defineHandler } from "stelisjs";
import { RequestTick } from "../commands/commands.ts";
import { Tick } from "../events/events.ts";

export const tickOnRequest = defineHandler({
  trigger: RequestTick,
  handler: async (_request, { fold, emit }) => {
    const last = await fold((n: number, e) => (Tick.is(e) ? e.payload.n : n), 0, {
      types: [Tick],
    });
    await emit(Tick.create({ n: last + 1 }));
  },
});
