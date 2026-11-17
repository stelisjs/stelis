import { afterEach, expect, test } from "vite-plus/test";
import { ExecuteCliCommand, RunStarted } from "../../system/stelis-events.js";
import { testApp, type TestApp, type TestStep } from "../../../testing/test-app.js";

let app: TestApp;

afterEach(async () => {
  await app.stop();
});

test("runs its command line as a step with its cwd and tags, and answers with its exit code and output", async () => {
  const ran: TestStep[] = [];
  app = await testApp(
    { db: "postgres://unused", events: {}, commands: {}, handlers: [] },
    {
      steps: (step) => {
        ran.push(step);
        return { exitCode: 2, output: "1 problem" };
      },
    },
  );
  const outcome = await app.send(
    ExecuteCliCommand.create({ command: "pnpm lint", cwd: "/work", tags: { issueNum: 3 } }),
  );

  expect(ran).toMatchObject([{ command: "pnpm lint", cwd: "/work" }]);
  expect(outcome).toMatchObject({
    status: "done",
    result: { runId: ran[0]!.runId, exitCode: 2, output: "1 problem" },
  });
  const [started] = (await app.events()).filter((entry) => RunStarted.is(entry));
  expect(started?.payload.tags).toMatchObject({
    issueNum: 3,
    handler: ExecuteCliCommand.name,
    command: "pnpm lint",
    cwd: "/work",
  });
});
