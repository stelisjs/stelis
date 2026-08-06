// Routing only: the mux owns no terminal, it just finds the host that does.

import { describe, expect, test } from "vitest";
import type { SessionHealth } from "../../sessions/session-host.js";
import type { SessionTerminals } from "../server.js";
import { combineTerminals } from "../terminal-mux.js";

function stubHost(taskIds: string[], taskType: string): SessionTerminals & {
  inputs: string[];
} {
  const inputs: string[] = [];
  return {
    inputs,
    has: (name) => taskIds.includes(name),
    snapshot: (): SessionHealth[] =>
      taskIds.map((taskId) => ({ taskId, taskType, status: "running" })),
    scrollback: (name) => [`${taskType}:${name}`],
    subscribe: (_name, listener) => {
      listener(`live from ${taskType}`);
      return () => {};
    },
    input: (_name, data) => {
      inputs.push(data);
    },
    resize: () => {},
  };
}

describe("combineTerminals", () => {
  const sessions = stubHost(["s-1"], "implement");
  const crons = stubHost(["c-1"], "tick");
  const mux = combineTerminals([sessions, crons]);

  test("owns what either host owns, and nothing else", () => {
    expect(mux.has("s-1")).toBe(true);
    expect(mux.has("c-1")).toBe(true);
    expect(mux.has("nope")).toBe(false);
  });

  test("one snapshot over all hosts", () => {
    expect(mux.snapshot()).toMatchObject([
      { taskId: "s-1", taskType: "implement" },
      { taskId: "c-1", taskType: "tick" },
    ]);
  });

  test("routes reads and writes to the owning host", () => {
    expect(mux.scrollback("c-1")).toEqual(["tick:c-1"]);
    const chunks: string[] = [];
    mux.subscribe("s-1", (chunk) => chunks.push(chunk));
    expect(chunks).toEqual(["live from implement"]);

    mux.input("c-1", "x");
    expect(crons.inputs).toEqual(["x"]);
    expect(sessions.inputs).toEqual([]);
  });

  test("a name nobody owns throws", () => {
    expect(() => mux.scrollback("nope")).toThrow(/No terminal for task "nope"/);
  });
});
