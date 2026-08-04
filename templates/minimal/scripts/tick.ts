// The clock: emits one `Tick` per run, numbered from the log's own history — a
// script that exits after every tick keeps no count of its own.

const url = process.env.ORCHID_URL ?? "http://localhost:1234";

const past = await fetch(`${url}/api/events?types=Tick`);
if (!past.ok) {
  throw new Error(`Reading Tick history failed: ${past.status} ${await past.text()}`);
}
const { events } = (await past.json()) as { events: { payload: { n: number } }[] };
const n = (events.at(-1)?.payload.n ?? 0) + 1;

const emitted = await fetch(`${url}/api/events`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ type: "Tick", payload: { n }, origin: "timer" }),
});
if (!emitted.ok) {
  throw new Error(`Emitting Tick ${n} failed: ${emitted.status} ${await emitted.text()}`);
}

console.log(`Tick ${n}`);
