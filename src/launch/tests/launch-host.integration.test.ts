// Real PTYs against real commands — integration for the processes it spawns,
// not for any store.

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { LaunchHost, type LaunchEntry } from "../launch-host.js";

const ORCHID_URL = "http://localhost:4242";

// Short enough that a restart sequence runs inside a test.
const backoff = { firstMs: 5, maxMs: 20, healthyMs: 10_000 };

let host: LaunchHost | undefined;

afterEach(async () => {
  await host?.stop();
  host = undefined;
});

function startHost(...entries: LaunchEntry[]): Promise<void> {
  host = new LaunchHost({
    entries,
    projectRoot: process.cwd(),
    backoff,
    killTimeoutMs: 500,
  });
  return host.start(ORCHID_URL);
}

const until = async (done: () => boolean): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const health = (name: string) => host!.snapshot().find((entry) => entry.name === name)!;

describe("LaunchHost", () => {
  test("a finished one-shot is stopped with exit 0 and its output in scrollback", async () => {
    await startHost({ name: "hi", command: "echo hi", restart: "never" });

    await until(() => health("hi").status === "stopped");
    expect(health("hi").exitCode).toBe(0);
    expect(health("hi").restarts).toBe(0);
    expect(host!.scrollback("hi").join("")).toContain("hi");
  });

  test('restart "always" relaunches after an exit, and scrollback spans runs', async () => {
    await startHost({ name: "loop", command: "echo tick" });

    await until(() => health("loop").restarts >= 2);
    expect(host!.scrollback("loop").join("")).toContain("tick");
  });

  test('restart "on-failure" leaves a clean exit down', async () => {
    await startHost({ name: "done", command: "echo done", restart: "on-failure" });

    await until(() => health("done").status === "stopped");
    expect(health("done").restarts).toBe(0);
  });

  test("input reaches the PTY and comes back out", async () => {
    await startHost({ name: "cat", command: "cat", restart: "never" });
    let received = "";
    const unsubscribe = host!.subscribe("cat", (chunk) => {
      received += chunk;
    });

    await until(() => health("cat").status === "running");
    host!.input("cat", "hello\r");
    await until(() => received.includes("hello"));
    unsubscribe();
  });

  // Nobody typed these commands, so the terminal says what it is running — once
  // per run, which is also what a restart is.
  test("each run echoes its command into the terminal, ahead of the output", async () => {
    await startHost({ name: "echoed", command: "echo tick" });
    const echoes = () => host!.scrollback("echoed").join("").split("$ echo tick").length - 1;

    // One echo per run, not one for the terminal.
    await until(() => echoes() >= 2);
    const output = host!.scrollback("echoed").join("");
    expect(output.indexOf("$ echo tick")).toBeLessThan(output.indexOf("tick\r\n"));
  });

  test("ORCHID_URL and ORCHID_CLAIM_ORIGIN are injected into the entry's environment", async () => {
    await startHost({
      name: "env",
      command: "echo $ORCHID_URL $ORCHID_CLAIM_ORIGIN",
      restart: "never",
    });

    await until(() => health("env").status === "stopped");
    const output = host!.scrollback("env").join("");
    expect(output).toContain(ORCHID_URL);
    expect(output).toContain("launch:env");
  });

  // The reason `env` is not a prop: with a shell in front, a variable is set the
  // way it is typed.
  test("an inline assignment in the command is visible to the child", async () => {
    await startHost({ name: "inline", command: "GREETING=hei printenv GREETING", restart: "never" });

    await until(() => health("inline").status === "stopped");
    expect(host!.scrollback("inline").join("")).toContain("hei");
  });

  test("stop leaves no surviving child", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "orchid-launch-")), "pid");
    await startHost({ name: "sleeper", command: `echo $$ > ${pidFile}; exec sleep 100` });
    await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "");
    const pid = Number(readFileSync(pidFile, "utf8").trim());

    await host!.stop();
    host = undefined;

    await until(() => !alive(pid));
  });

  // A sole simple command is exec'd by the shell in front, which then no longer
  // exists to swallow the signal — this is what a program that shuts down on
  // SIGTERM depends on.
  test("a sole simple command receives SIGTERM itself", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orchid-launch-"));
    const marker = join(dir, "caught");
    const script = join(dir, "trap.sh");
    writeFileSync(
      script,
      `trap 'echo caught > ${marker}; exit 0' TERM\n` +
        `echo ready\n` +
        `while :; do sleep 0.05; done\n`,
    );
    await startHost({ name: "trapper", command: `sh ${script}`, restart: "never" });
    await until(() => host!.scrollback("trapper").join("").includes("ready"));

    await host!.stop();
    host = undefined;

    expect(existsSync(marker)).toBe(true);
  });

  // A compound command keeps the shell alive in front of what it started, and a
  // shell forwards nothing: only signalling the process group reaches the rest.
  // The child here ignores SIGHUP, which is what the closing PTY would otherwise
  // deliver on its own once the shell was gone.
  test("a compound command leaves no survivor behind the shell", async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), "orchid-launch-")), "pids");
    await startHost({
      name: "compound",
      command: `trap '' HUP; sleep 100 & echo $$ $! > ${pidFile}; wait`,
    });
    await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "");
    const pids = readFileSync(pidFile, "utf8").trim().split(/\s+/).map(Number);
    expect(pids).toHaveLength(2);

    await host!.stop();
    host = undefined;

    await until(() => pids.every((pid) => !alive(pid)));
  });
});

// Signal 0 probes for existence; a reaped child is gone. Polled rather than
// asserted once: the kill returns before the kernel has reaped every child.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
