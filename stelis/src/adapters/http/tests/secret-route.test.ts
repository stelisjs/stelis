import { expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { EventLog } from "../../../core/events/event-log.js";
import type { RunService } from "../../../core/runs/run-service.js";
import { createStelisServer } from "../app.js";
import { buildCommandRegistry, command } from "../../../core/events/command.js";
import { buildEventRegistry } from "../../../core/events/event.js";
import { secret } from "../../../core/events/secret.js";
import { MemoryStore } from "../../../testing/memory-store.js";

test("a sent secret field takes the value, never a stored reference", async () => {
  const Connect = command("Connect", z.object({ token: secret("token").min(1) }));
  const events = buildEventRegistry({});
  const commands = buildCommandRegistry({ Connect });
  const store = new MemoryStore();
  const set = vi.fn(async () => ({ version: 1 }));
  const log = new EventLog({
    store,
    registry: events,
    commands,
    secrets: { token: { get: async () => "stored", set } },
  });
  const server = createStelisServer({ log, events, commands, runService: {} as RunService });
  const url = `http://127.0.0.1:${await server.listen(0)}`;
  const send = (token: unknown) =>
    fetch(`${url}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "Connect", payload: { token } }),
    });
  try {
    const written = await send("typed");
    expect(written.status).toBe(200);
    expect(await written.text()).not.toContain("typed");
    expect(set).toHaveBeenCalledWith("typed");
    expect(store.committed.map((row) => row.payload)).toEqual([
      { token: { secretRef: "token", version: 1 } },
    ]);

    const named = await send({ secretRef: "token" });
    expect(named.status).toBe(400);
    expect((await named.json()).error.code).toBe("secret_ref_refused");

    const blank = await send("");
    expect(blank.status).toBe(400);
    expect(set).toHaveBeenCalledTimes(1);
  } finally {
    await server.close();
  }
});
