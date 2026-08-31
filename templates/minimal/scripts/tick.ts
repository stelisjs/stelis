import { emit, readEvents } from "event-stelis";
import { Tick } from "../events/events.ts";

const ticks = await readEvents(Tick);
const n = (ticks.at(-1)?.payload.n ?? 0) + 1;

await emit(Tick.create({ n }));

console.log(`Tick ${n}`);
