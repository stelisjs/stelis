// Routing only: the mux owns no terminal, it just finds the host that does.

import { describe, expect, test } from "vitest";
import type { SessionHealth } from "../../runs/terminal.js";
import type { SessionTerminals } from "../server.js";
import { combineTerminals } from "../terminal-mux.js";

function stubHost(
  runIds: string[],
  runType: string,
): SessionTerminals & {
  inputs: string[];
} {
  const inputs: string[] = [];
  return {
    inputs,
    has: (name) => runIds.includes(name),
    snapshot: (): SessionHealth[] => runIds.map((runId) => ({ runId, runType, status: "running" })),
    scrollback: (name) => [`${runType}:${name}`],
    subscribe: (_name, listener) => {
      listener(`live from ${runType}`);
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
  const bots = stubHost(["c-1"], "tick");
  const mux = combineTerminals([sessions, bots]);

  test("owns what either host owns, and nothing else", () => {
    expect(mux.has("s-1")).toBe(true);
    expect(mux.has("c-1")).toBe(true);
    expect(mux.has("nope")).toBe(false);
  });

  test("one snapshot over all hosts", () => {
    expect(mux.snapshot()).toMatchObject([
      { runId: "s-1", runType: "implement" },
      { runId: "c-1", runType: "tick" },
    ]);
  });

  test("routes reads and writes to the owning host", () => {
    expect(mux.scrollback("c-1")).toEqual(["tick:c-1"]);
    const chunks: string[] = [];
    mux.subscribe("s-1", (chunk) => chunks.push(chunk));
    expect(chunks).toEqual(["live from implement"]);

    mux.input("c-1", "x");
    expect(bots.inputs).toEqual(["x"]);
    expect(sessions.inputs).toEqual([]);
  });

  test("a name nobody owns throws", () => {
    expect(() => mux.scrollback("nope")).toThrow(/No terminal for run "nope"/);
  });
});
