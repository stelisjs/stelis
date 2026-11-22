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
  startCentralServer,
  type CentralServer,
} from "../../testing/central-server.js";
import {
  killSpawned,
  spawnCli,
  stopCli,
  waitForOutput,
} from "../../../test/helpers/cli.js";

const cwd = fileURLToPath(
  new URL("../../../test/fixtures/central-project", import.meta.url),
);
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

const functionProject = fileURLToPath(
  new URL("../../../test/fixtures/function-project", import.meta.url),
);
const WORKER = "https://tiles-functions.example.workers.dev";

test("stelis deploy uploads the manifest of a group's Worker with the app token", async () => {
  const deploy = spawnCli(["deploy", "functions", "--url", WORKER], {
    cwd: functionProject,
    env: env(),
  });

  expect(await deploy.exited).toBe(0);
  expect(deploy.output()).toMatch(
    /functions\s+https:\/\/tiles-functions\.example\.workers\.dev/,
  );
  expect(server.manifests).toEqual([
    expect.objectContaining({
      function: { group: "functions", url: WORKER },
      commands: expect.objectContaining({
        RequestSample: {
          group: "functions",
          schema: expect.objectContaining({ type: "object" }),
        },
        "stelis.ExecuteCliCommand": expect.objectContaining({
          group: "laptop",
        }),
      }),
      processManagers: {
        settle: {
          group: "functions",
          triggers: [{ event: "SampleRequested" }],
        },
      },
      origins: ["https://tiles.example.com"],
    }),
  ]);
});

test("stelis deploy refuses a debounced process manager in the group, and a wrong app token", async () => {
  const debounced = spawnCli(["deploy", "functions", "--url", WORKER], {
    cwd: functionProject,
    env: { ...env(), DEBOUNCE: "1" },
  });
  expect(await debounced.exited).not.toBe(0);
  expect(debounced.output()).toContain(
    'Process manager "settle" in group "functions" sets `debounce`',
  );

  const wrongToken = spawnCli(["deploy", "functions", "--url", WORKER], {
    cwd: functionProject,
    env: env("wrong"),
  });
  expect(await wrongToken.exited).not.toBe(0);
  expect(wrongToken.output()).toMatch(/PUT \S+\/manifest answered 401/);

  const local = spawnCli(["deploy", "functions", "--url", WORKER], {
    cwd: cwd.replace("central-project", "cli-project"),
    env: env(),
  });
  expect(await local.exited).not.toBe(0);
  expect(local.output()).toContain(
    "it needs `api: central(...)` in the config.",
  );
  expect(server.manifests).toEqual([]);
});
