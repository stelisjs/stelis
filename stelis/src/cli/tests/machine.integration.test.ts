import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  buildCommandRegistry,
  command,
} from "../../core/eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import {
  startStoreServer,
  type StoreServer,
} from "../../testing/store-server.js";
import {
  killSpawned,
  spawnCli,
  stopCli,
  waitForOutput,
} from "../../../test/helpers/cli.js";

const cwd = fileURLToPath(
  new URL("../../../test/fixtures/machine-project", import.meta.url),
);
const Note = command("Note", z.object({ text: z.string() }));

let server: StoreServer;

beforeEach(async () => {
  server = await startStoreServer({ token: "secret" });
});

afterEach(async () => {
  killSpawned();
  await server.close();
});

function env(): Record<string, string> {
  return { STELIS_API_URL: server.url, STELIS_TOKEN: "secret" };
}

test("a machine claims a command through the API at STELIS_API_URL and appends what its handler emits", async () => {
  const laptop = spawnCli(["start", "myMac", "--name", "laptop"], {
    cwd,
    env: env(),
  });
  await waitForOutput(laptop, /myMac\s+handlers .*\bNote\b/);
  const log = new EventLog({
    store: server.store,
    registry: buildEventRegistry({}),
    commands: buildCommandRegistry({ Note }),
  });

  const [sent] = await log.append(Note.create({ text: "hello" }), {
    origin: "test",
  });

  await expect
    .poll(
      () =>
        server.store.committed
          .filter(
            (row) =>
              (row.metadata as { causationId?: string }).causationId ===
              sent!.id,
          )
          .map((row) => [row.type, row.streamId, row.version]),
      { timeout: 15_000 },
    )
    .toEqual(
      expect.arrayContaining([
        ["stelis.CommandClaimed", `stelis.command-${sent!.id}`, 1],
        ["Noted", "$all", null],
      ]),
    );
  expect(server.store.committed.map((row) => row.type)).toContain(
    "stelis.MachineStarted",
  );
  expect(await stopCli(laptop)).toBe(0);
});

test("a log with events at a schema version the config cannot read fails the start", async () => {
  await server.store.append({
    events: [
      {
        type: "Noted",
        payload: { text: "new" },
        metadata: {},
        schemaVersion: 9,
      },
    ],
  });

  const laptop = spawnCli(["start", "myMac"], { cwd, env: env() });

  expect(await laptop.exited).not.toBe(0);
  expect(laptop.output()).toContain(
    "The event log has events this build cannot read:",
  );
  expect(laptop.output()).toContain("Noted v9 (1 event)");
});
