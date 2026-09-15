import { emit, readLastEvent } from "stelisjs";
import { Tick } from "../events/events.ts";

const tick = await readLastEvent(Tick);
const n = (tick?.payload.n ?? 0) + 1;

await emit(Tick.create({ n }));

console.log(`Tick ${n}`);
