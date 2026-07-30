// Polls forever and never reads its signal: what a second interrupt has to get past.
import { defineFeeder } from "event-orchid";

export default defineFeeder({
  name: "stubborn",
  start: () =>
    new Promise<void>(() => {
      setInterval(() => {}, 50);
    }),
});
