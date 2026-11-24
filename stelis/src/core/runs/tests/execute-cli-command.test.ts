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

test("runs its command line as a step with its cwd and tags, and answers with its exit code and output", async () => {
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
    ExecuteCliCommand.create({
      command: "pnpm lint",
      cwd: "/work",
      tags: { issueNum: 1 },
    }),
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
    issueNum: 1,
    commandId: expect.any(String),
    handler: ExecuteCliCommand.name,
    command: "pnpm lint",
    cwd: "/work",
  });
});

test("with throws, an exit code other than 0 fails the command with its output", async () => {
  const outputs = ["1 problem\n", ""];
  app = await testApp(
    {
      api: local({ db: "postgres://unused" }),
      events: {},
      commands: {},
      handlers: [executeCliCommandHandler],
    },
    { steps: () => ({ exitCode: 2, output: outputs.shift() ?? "" }) },
  );
  const lint = ExecuteCliCommand.create({ command: "pnpm lint", throws: true });

  expect(await app.send(lint)).toMatchObject({
    status: "failed",
    reason: "1 problem",
  });
  expect(await app.send(lint)).toMatchObject({
    status: "failed",
    reason: "pnpm lint exited with code 2.",
  });
});

test("with throws, an exit code of 0 answers as it does without", async () => {
  app = await testApp(
    {
      api: local({ db: "postgres://unused" }),
      events: {},
      commands: {},
      handlers: [executeCliCommandHandler],
    },
    { steps: () => ({ exitCode: 0, output: "clean" }) },
  );
  const outcome = await app.send(
    ExecuteCliCommand.create({ command: "pnpm lint", throws: true }),
  );

  expect(outcome).toMatchObject({
    status: "done",
    result: { exitCode: 0, output: "clean" },
  });
});
