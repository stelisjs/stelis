// Rebuilds its state the event-sourced way: the last `Tick` in history says what
// it already emitted, so the next one continues the count instead of restarting it.
// Hosted by `orchid start` and run standalone by `orchid feeder`, unchanged.
import { defineFeeder } from "event-orchid";
import { Tick } from "./events.ts";

export default defineFeeder({
  name: "counting",
  start: async ({ emit, events }) => {
    let last = 0;
    for await (const past of events.read({ types: [Tick.name] })) {
      if (Tick.is(past)) last = past.payload.n;
    }
    await emit(Tick.create({ n: last + 1 }));
  },
});
