import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { event } from "../../event-store/event.js";
import { task } from "../../tasks/task.js";
import { ConfigError, DEFAULT_PORT, loadConfig, type SessionTask } from "../../index.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fixture = (name: string) => resolve(fixtures, name);

const sessionTask = (input: Record<string, unknown>): SessionTask => ({
  taskId: "t-1",
  taskType: "review",
  input,
  correlationId: "corr",
  prompt: "review it",
});

describe("loadConfig", () => {
  test("loads and validates a valid config on Node 24", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()].sort()).toEqual([
      "OrderPlaced",
      "OrderShipped",
    ]);
  });

  test("loads a plain config.js", async () => {
    const loaded = await loadConfig(fixture("valid-js"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()]).toEqual(["OrderPlaced"]);
  });

  test("defaults missing tasks, workflows and session entries", async () => {
    const loaded = await loadConfig(fixture("defaults"));

    expect(loaded.config.tasks).toEqual({});
    expect(loaded.config.workflows).toEqual([]);
    expect(loaded.config.sessionConfig).toEqual([]);
    expect(loaded.config.crons).toEqual({});
    expect(loaded.config.port).toBe(DEFAULT_PORT);
  });

  test("keeps session entries as declared, defaulting nothing per entry", async () => {
    const loaded = await loadConfig(fixture("session-project"));

    expect(loaded.config.sessionConfig).toMatchObject([
      {
        types: ["implement"],
        cwd: "../the-repo",
        maxConcurrent: 3,
        command: "work-on --model opus",
        reopen: "resume-work-on",
      },
      { types: ["write-docs"], command: "write-docs-for" },
      { types: ["review"], command: expect.any(Function) },
    ]);
  });

  test("keeps a session command written as a function of the task", async () => {
    const loaded = await loadConfig(fixture("session-project"));

    const { command } = loaded.config.sessionConfig[2]!;
    expect(typeof command === "function" && command(sessionTask({ model: "opus" }))).toBe(
      "review-with --model opus",
    );
  });

  test("rejects a session command that is neither a string nor a function", async () => {
    await expect(loadConfig(fixture("bad-session-command"))).rejects.toThrow(
      /takes one shell string in "command", or a function of the task/,
    );
  });

  // What works a task is the project's own: an entry that declares none names task
  // types nothing will run.
  test("rejects a session entry with no command", async () => {
    await expect(loadConfig(fixture("missing-session-command"))).rejects.toThrow(
      /takes one shell string in "command", or a function of the task/,
    );
  });

  test("rejects a session reopen that is neither a string nor a function", async () => {
    await expect(loadConfig(fixture("bad-session-reopen"))).rejects.toThrow(
      /"reopen" in a "sessionConfig" entry takes one shell string, or a function/,
    );
  });

  test("rejects a task type claimed by two session entries", async () => {
    await expect(loadConfig(fixture("duplicate-session-type"))).rejects.toThrow(
      /task type "review" is claimed by two entries in "sessionConfig"/,
    );
  });

  test("rejects a config still declaring the removed `pipelines` key", async () => {
    await expect(loadConfig(fixture("removed-pipelines-key"))).rejects.toThrow(
      /declares "pipelines".*`workflows`.*`handlers`/s,
    );
  });

  test("rejects two workflows sharing a name", async () => {
    await expect(loadConfig(fixture("duplicate-workflow"))).rejects.toThrow(
      /Workflow "issueFlow" .* is defined twice/,
    );
  });

  test("keeps cron entries as declared", async () => {
    const loaded = await loadConfig(fixture("cron-project"));

    expect(loaded.config.crons).toEqual({
      refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
      nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
    });
  });

  test("rejects a cron expression that does not parse", async () => {
    await expect(loadConfig(fixture("bad-cron"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("bad-cron"))).rejects.toThrow(
      /crons\.tick\.cron: not a valid cron expression/,
    );
  });

  test("rejects a cron expression that never matches a date", async () => {
    await expect(loadConfig(fixture("dead-cron"))).rejects.toThrow(
      /never matches a date/,
    );
  });

  test("rejects a cron entry in the reserved namespace", async () => {
    await expect(loadConfig(fixture("reserved-cron"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("reserved-cron"))).rejects.toThrow(
      /Cron "stelis.tick" .* reserved/,
    );
  });

  test("rejects a cron entry reusing a task type from `tasks`", async () => {
    await expect(loadConfig(fixture("cron-task-collision"))).rejects.toThrow(
      /Cron "review" .* reuses a task type declared in `tasks`/,
    );
  });

  test("rejects a cron entry whose type a session entry claims", async () => {
    await expect(loadConfig(fixture("cron-session-collision"))).rejects.toThrow(
      /Cron "tick" .* also claimed by a "sessionConfig" entry/,
    );
  });

  test("keeps a declared port", async () => {
    expect((await loadConfig(fixture("valid"))).config.port).toBe(4321);
  });

  // Otherwise the failure is a raw ERR_SOCKET_BAD_PORT from the listen call,
  // long after the loader has promised the config is good.
  test("rejects a port outside the valid range", async () => {
    await expect(loadConfig(fixture("bad-port"))).rejects.toThrow(
      /port: "port" must be a whole number between 0 and 65535/,
    );
  });

  test("maps task keys to their type names", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.taskTypeOf(loaded.config.tasks.shipOrder)).toBe("shipOrder");
    expect(loaded.taskTypeOf(loaded.config.tasks.cancelOrder)).toBe("cancelOrder");

    const unregistered = task({
      input: z.object({}),
      prompt: () => "unregistered",
      onSuccess: event("Unregistered", z.object({})),
      onFail: event("UnregisteredFail", z.object({})),
    });
    expect(loaded.taskTypeOf(unregistered)).toBeUndefined();
  });

  test("rejects a missing default export", async () => {
    await expect(loadConfig(fixture("no-default"))).rejects.toThrow(
      /default export/,
    );
  });

  test("rejects duplicate event names", async () => {
    await expect(loadConfig(fixture("duplicate-events"))).rejects.toThrow(
      /[Dd]uplicate event name/,
    );
  });

  test("rejects an events record holding a value that is not an event definition", async () => {
    await expect(loadConfig(fixture("non-event-export"))).rejects.toThrow(
      /Export "comment" is not an event definition/,
    );
  });

  test("loads commands as a registry of their own", async () => {
    const loaded = await loadConfig(fixture("workflow-project"));

    expect([...loaded.commands.keys()]).toEqual(["SlowRequested"]);
    expect(loaded.events.has("SlowRequested")).toBe(false);
  });

  test("rejects a command with two handlers, naming both", async () => {
    await expect(loadConfig(fixture("duplicate-command-handler"))).rejects.toThrow(
      /Command "Summarize" has two handlers: workflow "first" and workflow "second"/,
    );
  });

  test("a handler is a command's one handler, and `emitFromUi` loads", async () => {
    const loaded = await loadConfig(fixture("handler-project"));
    expect(loaded.config.handlers.map((def) => def.trigger.name)).toEqual(["Hide"]);
    expect(loaded.config.emitFromUi).toBe(false);
  });

  test("rejects a command with both a workflow and a handler", async () => {
    await expect(loadConfig(fixture("handler-and-workflow"))).rejects.toThrow(
      /Command "Summarize" has two handlers: workflow "flow" and handler for "Summarize"/,
    );
  });

  test("rejects a command nothing handles", async () => {
    await expect(loadConfig(fixture("command-without-handler"))).rejects.toThrow(
      /Command "Summarize" has no handler/,
    );
  });

  test("rejects a command sharing its name with an event", async () => {
    await expect(loadConfig(fixture("command-named-like-event"))).rejects.toThrow(
      /Command "Summarize" .* shares its name with an event/,
    );
  });

  test("reports a missing config file distinctly from a Node-version problem", async () => {
    await expect(loadConfig(fixture("does-not-exist"))).rejects.toThrow(
      /No config\.ts or config\.js found/,
    );
  });

  test("surfaces the user's own error when config.ts throws while loading", async () => {
    await expect(loadConfig(fixture("throws-on-load"))).rejects.toThrow(
      /boom from config\.ts/,
    );
  });

  test("rejects a config missing the required events field", async () => {
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(
      /"events"/,
    );
  });

  test("rejects a config missing the required db field", async () => {
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(/"db"/);
  });

  test("rejects two task keys sharing the same definition", async () => {
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(
      /shipOrder.*alsoShipOrder|alsoShipOrder.*shipOrder/,
    );
  });

  test("rejects a task key in the reserved namespace", async () => {
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(
      /stelis\.ask.*reserved|reserved.*stelis\.ask/,
    );
  });
});
