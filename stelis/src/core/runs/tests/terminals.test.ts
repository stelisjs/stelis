import { describe, expect, test } from "vite-plus/test";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import {
  combineTerminals,
  RunTerminal,
  watchKeys,
  type SessionHealth,
  type SessionTerminals,
} from "../services/terminals.js";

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
    snapshot: (): SessionHealth[] =>
      runIds.map((runId) => ({ runId, runType, status: "running" })),
    scrollback: (name) => [`${runType}:${name}`],
    subscribe: (_name, listener) => {
      listener(`live from ${runType}`);
      return () => {};
    },
    attach: (name, listener) => {
      listener(`${runType}:${name}`);
      listener(`live from ${runType}`);
      return () => {};
    },
    input: (_name, data) => {
      inputs.push(data);
    },
    resize: () => {},
    onChange: () => () => {},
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

describe("RunTerminal", () => {
  test("a viewer attached before the spawn sees every process it runs", async () => {
    const processes = new FakeProcessHost(() => undefined);
    const terminal = new RunTerminal("run");
    const seen: string[] = [];
    terminal.subscribe((chunk) => seen.push(chunk));
    expect(terminal.scrollback()).toEqual([]);

    const exited = terminal.spawn(processes, {
      label: "run",
      command: "first",
      vars: {},
    });
    expect(terminal.startedAt).toBeDefined();
    processes.processes[0]!.write("one");
    processes.processes[0]!.exit(0);
    expect(await exited).toBe(0);
    expect(terminal.startedAt).toBeUndefined();

    const reopened = terminal.spawn(processes, {
      label: "run",
      command: "again",
      vars: {},
    });
    processes.processes[1]!.write("two");
    terminal.kill("SIGTERM");
    expect(await reopened).toBe(143);
    expect(seen).toEqual(["one", "two"]);
    expect(terminal.scrollback()).toEqual(["one", "two"]);
  });
});

test("watchKeys reports Enter and Esc keypresses and passes every input on", () => {
  const host = stubHost(["s-1"], "implement");
  const pressed: [string, string][] = [];
  const watched = watchKeys(host, (runId, key) => pressed.push([runId, key]));

  for (const data of [
    "a",
    "\r",
    "\x1b",
    "\x1b[I",
    "\x1b\r",
    "\x1b[200~one\rtwo\x1b[201~",
  ]) {
    watched.input("s-1", data);
  }

  expect(pressed).toEqual([
    ["s-1", "enter"],
    ["s-1", "escape"],
  ]);
  expect(host.inputs).toHaveLength(6);
});
