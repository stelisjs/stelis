import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { command, query } from "../../events/command.js";
import { defineHandler } from "../../runs/reaction.js";
import { RunStarted, SessionTurnEnded, StepExited } from "../../system/stelis-events.js";
import { testApp, type TestApp, type TestStep } from "../../../testing/test-app.js";
import { sessionCommand } from "../session-launcher.js";
import { defineSessionType, SessionOptions } from "../session-type.js";

const Lookup = query("Lookup", z.object({}));
const Saved = command("Saved", z.object({}));
const Work = command(
  "Work",
  z.object({
    title: z.string(),
    values: z.record(z.string(), z.string()).optional(),
    prompt: z.string().optional(),
    resume: z.string().optional(),
    endOnSave: z.boolean().optional(),
    ...SessionOptions.shape,
  }),
);

const fix = defineSessionType({
  id: "fix",
  name: "Fix",
  prompt: "Fix issue {{issueNum}}.\n",
  model: "sonnet",
  tools: [Lookup],
  flags: ["--add-dir", "/tmp/logs"],
});

const config = {
  db: "postgres://unused",
  events: {},
  commands: { Work, Lookup, Saved },
  mcp: { tools: [Lookup] },
  sessionTypes: [fix],
  handlers: [
    defineHandler({ trigger: Lookup, handler: async () => ({}) }),
    defineHandler({ trigger: Saved, handler: async () => {} }),
    defineHandler({
      trigger: Work,
      concurrency: { limit: Infinity },
      handler: async ({ payload: { endOnSave, ...options } }, { runSession }) => {
        const { outcome, message, sessionId, runId, entry } = await runSession(fix, {
          ...options,
          cwd: "/work",
          tags: { ticket: 7 },
          endOn: endOnSave ? Saved : "turn",
        });
        return { outcome, message, sessionId, runId, ended: entry?.type };
      },
    }),
  ],
};

const STELIS_URL = "http://stelis.test";

let app: TestApp;
let ran: TestStep[];

afterEach(async () => {
  await app.stop();
});

async function started(script: (step: TestStep) => Record<string, unknown> | Promise<never>) {
  ran = [];
  app = await testApp(config, {
    steps: (step) => {
      ran.push(step);
      return script(step);
    },
  });
}

const pending = () => new Promise<never>(() => {});

const nth = (n: number) => vi.waitFor(() => ran[n - 1] ?? expect.fail(`no step ${n} yet`));

const sessionTags = async () =>
  (await app.events()).filter((entry) => RunStarted.is(entry)).map((entry) => entry.payload.tags);

test("a session starts with its type's prompt, defaults, tools and flags, and ends at its turn end", async () => {
  await started(pending);
  const working = app.send(Work.create({ title: "1 Fix login", values: { issueNum: "1" } }));
  const step = await nth(1);

  expect(step.command).toBe(
    sessionCommand(STELIS_URL, step.runId, fix, { model: "sonnet" }, [
      "--session-id",
      step.runId,
      "Fix issue 1.",
    ]),
  );
  expect(step.command).toContain("--model sonnet --add-dir /tmp/logs --session-id");
  expect(step.command).toContain("mcp__stelis__Lookup");
  expect(step.command).toContain(`${STELIS_URL}/api/runs/${step.runId}/turn-end`);
  expect(step.command).toContain(`${STELIS_URL}/api/runs/${step.runId}/turn-start`);
  expect(step.cwd).toBe("/work");
  expect(await sessionTags()).toMatchObject([
    {
      ticket: 7,
      session: {
        id: step.runId,
        type: "fix",
        title: "1 Fix login",
        prompt: "Fix issue 1.",
        model: "sonnet",
      },
    },
  ]);

  await app.endTurn(step.runId, "Fixed it.");
  expect(await working).toMatchObject({
    status: "done",
    result: {
      outcome: "done",
      message: "Fixed it.",
      sessionId: step.runId,
      runId: step.runId,
      ended: SessionTurnEnded.name,
    },
  });
});

test("a call's model, effort, permission mode and prompt win over the type's", async () => {
  await started(pending);
  void app.send(
    Work.create({
      title: "Tidy",
      prompt: "Tidy up.",
      model: "haiku",
      effort: "low",
      permissionMode: "plan",
    }),
  );
  const step = await nth(1);
  expect(step.command).toBe(
    sessionCommand(
      STELIS_URL,
      step.runId,
      fix,
      { model: "haiku", effort: "low", permissionMode: "plan" },
      ["--session-id", step.runId, "Tidy up."],
    ),
  );
});

test("an empty prompt starts Claude with none", async () => {
  await started(pending);
  void app.send(Work.create({ title: "Chat", prompt: "" }));
  const step = await nth(1);
  expect(step.command).toBe(
    sessionCommand(STELIS_URL, step.runId, fix, { model: "sonnet" }, ["--session-id", step.runId]),
  );
  expect((await sessionTags())[0]?.["session"]).not.toHaveProperty("prompt");
});

test("resuming a session kills its previous run and starts a new one under the same session id", async () => {
  await started(pending);
  const first = app.send(Work.create({ title: "1 Fix", values: { issueNum: "1" } }));
  const opened = await nth(1);
  await app.endTurn(opened.runId);
  await first;

  const second = app.send(Work.create({ title: "1 Fix", prompt: "Go on.", resume: opened.runId }));
  const resumed = await nth(2);
  expect(resumed.command).toBe(
    sessionCommand(STELIS_URL, resumed.runId, fix, { model: "sonnet" }, [
      "--resume",
      opened.runId,
      "Go on.",
    ]),
  );
  const entries = await app.events();
  const exited = entries.findIndex((entry) => StepExited.is(entry));
  const restarted = entries.findLastIndex((entry) => RunStarted.is(entry));
  expect(entries[exited]?.payload).toEqual({ runId: opened.runId, exitCode: 143 });
  expect(exited).toBeLessThan(restarted);
  expect((await sessionTags())[1]?.["session"]).toMatchObject({ id: opened.runId });

  await app.endTurn(resumed.runId, "Done.");
  expect((await second).result).toMatchObject({
    outcome: "done",
    message: "Done.",
    sessionId: opened.runId,
    runId: resumed.runId,
  });
});

test("a session can end on an entry its run appends instead of the turn end", async () => {
  await started(pending);
  const working = app.send(Work.create({ title: "Plan", prompt: "Plan.", endOnSave: true }));
  const step = await nth(1);
  await app.endTurn(step.runId);
  await app.settled();
  await app.send(Saved.create({}), { runId: step.runId });
  expect((await working).result).toMatchObject({ outcome: "done", ended: Saved.name });
});

test("a session whose process exits before its turn ends is done on 0 and failed otherwise", async () => {
  await started(({ command }) => ({ exitCode: command.endsWith("ok") ? 0 : 1 }));
  expect((await app.send(Work.create({ title: "A", prompt: "ok" }))).result).toMatchObject({
    outcome: "done",
  });
  expect((await app.send(Work.create({ title: "B", prompt: "no" }))).result).toMatchObject({
    outcome: "failed",
  });
});

test("a prompt that uses a placeholder the caller does not set rejects the command", async () => {
  await started(pending);
  expect(await app.send(Work.create({ title: "1 Fix" }))).toMatchObject({
    status: "rejected",
    reason: "The Fix prompt uses {{issueNum}}, which is not set here.",
  });
});

test("saved settings survive in the log and start the sessions after them", async () => {
  await started(pending);
  const { url, close } = await app.serve();
  try {
    const listed = await (await fetch(`${url}/api/session-types`)).json();
    expect(listed).toMatchObject({
      sessionTypes: [
        {
          id: "fix",
          name: "Fix",
          settings: {
            config: { prompt: "Fix issue {{issueNum}}.\n", model: "sonnet" },
            version: 0,
          },
        },
      ],
    });
    const save = (body: unknown) =>
      fetch(`${url}/api/session-types/fix/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const saved = await save({
      config: { prompt: "Review {{issueNum}}.", model: "opus", effort: "max" },
      version: 0,
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      config: { prompt: "Review {{issueNum}}.", model: "opus", effort: "max" },
      version: 1,
    });
    expect((await save({ config: { model: "opus" }, version: 1 })).status).toBe(400);
    expect((await fetch(`${url}/api/session-types/nope/settings`, { method: "PUT" })).status).toBe(
      404,
    );

    void app.send(Work.create({ title: "1 Review", values: { issueNum: "1" } }));
    const step = await nth(1);
    expect(step.command).toBe(
      sessionCommand(STELIS_URL, step.runId, fix, { model: "opus", effort: "max" }, [
        "--session-id",
        step.runId,
        "Review 1.",
      ]),
    );
  } finally {
    await close();
  }
});

test("the turn hooks record turns of session runs and refuse other runs", async () => {
  await started(pending);
  const { url, close } = await app.serve();
  try {
    void app.send(Work.create({ title: "Chat", prompt: "Hi." }));
    const step = await nth(1);
    const post = (runId: string, path: string, body: unknown = {}) =>
      fetch(`${url}/api/runs/${runId}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post(step.runId, "turn-start", { prompt: "Hi." })).status).toBe(200);
    expect(
      (
        await post(step.runId, "turn-end", {
          session_id: step.runId,
          last_assistant_message: "Hello.",
        })
      ).status,
    ).toBe(200);
    expect((await post("nope", "turn-end")).status).toBe(404);
    const turns = (await app.events())
      .filter((entry) => entry.type.startsWith("stelis.SessionTurn"))
      .map(({ type, payload, runId }) => ({ type, payload, runId }));
    expect(turns).toEqual([
      {
        type: "stelis.SessionTurnStarted",
        payload: { runId: step.runId, sessionId: step.runId },
        runId: step.runId,
      },
      {
        type: "stelis.SessionTurnEnded",
        payload: { runId: step.runId, sessionId: step.runId, message: "Hello." },
        runId: step.runId,
      },
    ]);
  } finally {
    await close();
  }
});
