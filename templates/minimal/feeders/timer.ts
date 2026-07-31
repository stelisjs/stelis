// A feeder brings outside-world facts onto the bus. This one is a clock: a `Tick`
// on start and one every interval after that.
//
// The count comes from history, not from process memory — replaying its own past
// output before going live is how a feeder deduplicates across restarts, and it is
// what `events.read` is for.
import { defineFeeder } from "event-orchid";
import { Tick } from "../events/events.ts";

const EVERY_MS = 30_000;

export const timer = defineFeeder({
  name: "timer",
  start: async ({ emit, events, signal }) => {
    let n = 0;
    for await (const past of events.read({ types: [Tick.name] })) {
      if (Tick.is(past)) n = past.payload.n;
    }

    while (!signal.aborted) {
      await emit(Tick.create({ n: ++n }));
      await sleep(EVERY_MS, signal);
    }
  },
});

// Leaves the wait on the shutdown signal, so `orchid start` stops without waiting
// out the interval. A signal that aborted while the emit above was in flight has
// no `abort` event left to fire, so it is checked rather than only listened for.
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
