import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildCommandRegistry, command } from "../../core/eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { startCentralServer, type CentralServer } from "../../testing/central-server.js";
import { killSpawned, spawnCli, stopCli, waitForOutput } from "../../../test/helpers/cli.js";

const cwd = fileURLToPath(new URL("../../../test/fixtures/central-project", import.meta.url));
const Note = command("Note", z.object({ text: z.string() }));

let server: CentralServer;

beforeEach(async () => {
  server = await startCentralServer({ app: "tiles", token: "secret" });
});

afterEach(async () => {
  killSpawned();
  await server.close();
});

function env(token = "secret"): Record<string, string> {
  return {
    CENTRAL_URL: server.url,
    STELIS_APP_TOKEN: token,
    DATABASE_URL: "postgres://nobody@127.0.0.1:1/nothing",
  };
}

test("a group claims a command through the central API and appends what its handler emits", async () => {
  const laptop = spawnCli(["start", "myMac", "--name", "laptop"], { cwd, env: env() });
  await waitForOutput(laptop, /myMac\s+handlers .*\bNote\b/);
  const log = new EventLog({
    store: server.store,
    registry: buildEventRegistry({}),
    commands: buildCommandRegistry({ Note }),
  });

  const [sent] = await log.append(Note.create({ text: "hello" }), { origin: "test" });

  await expect
    .poll(
      () =>
        server.store.committed
          .filter((row) => (row.metadata as { causationId?: string }).causationId === sent!.id)
          .map((row) => [row.type, row.streamId, row.version]),
      { timeout: 15_000 },
    )
    .toEqual(
      expect.arrayContaining([
        ["stelis.CommandClaimed", `stelis.command-${sent!.id}`, 1],
        ["Noted", "$all", null],
      ]),
    );
  expect(server.store.committed.map((row) => row.type)).toContain("stelis.MachineStarted");
  expect(await stopCli(laptop)).toBe(0);
});

test("a central API needs the app token, a group, and no --api", async () => {
  const noToken = spawnCli(["start", "myMac"], { cwd, env: env("") });
  expect(await noToken.exited).not.toBe(0);
  expect(noToken.output()).toContain(
    "`api: central(...)` reads the app token from STELIS_APP_TOKEN, which is not set.",
  );

  const noGroup = spawnCli(["start"], { cwd, env: env() });
  expect(await noGroup.exited).not.toBe(0);
  expect(noGroup.output()).toContain(
    "With `api: central(...)` the API runs on the central service, so `stelis start` needs at least one group. The groups are: myMac.",
  );

  const api = spawnCli(["start", "--api", "myMac"], { cwd, env: env() });
  expect(await api.exited).not.toBe(0);
  expect(api.output()).toContain("`stelis start` takes no --api");
});

test("a log with events at a schema version the config cannot read fails the start", async () => {
  await server.store.append({
    events: [{ type: "Noted", payload: { text: "new" }, metadata: {}, schemaVersion: 9 }],
  });

  const laptop = spawnCli(["start", "myMac"], { cwd, env: env() });

  expect(await laptop.exited).not.toBe(0);
  expect(laptop.output()).toContain("The event log has events this build cannot read:");
  expect(laptop.output()).toContain("Noted v9 (1 event)");
});
