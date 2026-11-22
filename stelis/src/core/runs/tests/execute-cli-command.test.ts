import { afterEach, expect, test } from "vite-plus/test";
import { ExecuteCliCommand } from "../../system/commands/stelis-commands.js";
import { RunStarted } from "../../system/events/stelis-events.js";
import {
  testApp,
  type TestApp,
  type TestStep,
} from "../../../testing/test-app.js";
import { executeCliCommandHandler } from "../handlers/execute-cli-command.js";
import { local } from "../../config/definitions/api.js";

let app: TestApp;

afterEach(async () => {
  await app.stop();
});

test("runs its command line as a step with its cwd, and answers with its exit code and output", async () => {
  const ran: TestStep[] = [];
  app = await testApp(
    {
      api: local({ db: "postgres://unused" }),
      events: {},
      commands: {},
      handlers: [executeCliCommandHandler],
    },
    {
      steps: (step) => {
        ran.push(step);
        return { exitCode: 2, output: "1 problem" };
      },
    },
  );
  const outcome = await app.send(
    ExecuteCliCommand.create({ command: "pnpm lint", cwd: "/work" }),
  );

  expect(ran).toMatchObject([{ command: "pnpm lint", cwd: "/work" }]);
  expect(outcome).toMatchObject({
    status: "done",
    result: { runId: ran[0]!.runId, exitCode: 2, output: "1 problem" },
  });
  const [started] = (await app.events()).filter((entry) =>
    RunStarted.is(entry),
  );
  expect(started?.payload.tags).toEqual({
    commandId: expect.any(String),
    handler: ExecuteCliCommand.name,
    command: "pnpm lint",
    cwd: "/work",
  });
});
