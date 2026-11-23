import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { LiveMachines } from "../services/live-machines.js";
import { MemoryTimers } from "../services/memory-timers.js";

const laptop = { machineId: "m1", machine: "laptop", groups: ["myMac"] };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("expect keeps the time a machine's timer is already set for", () => {
  const timers = new MemoryTimers();
  const at = new Date(Date.now() + 5_000);
  timers.set("machine:m1", at);
  const lost = vi.fn();
  const machines = new LiveMachines({ timers, lost, lostAfterMs: 30_000 });

  machines.expect(laptop);

  expect(timers.at("machine:m1")).toEqual(at);
  vi.advanceTimersByTime(5_000);
  expect(lost).toHaveBeenCalledWith("m1");
  expect(machines.list()).toEqual([]);
});

test("a machine that opens again before its timer fires is not lost", () => {
  const timers = new MemoryTimers();
  const lost = vi.fn();
  const machines = new LiveMachines({ timers, lost, lostAfterMs: 30_000 });
  machines.opened(laptop);

  machines.closed("m1", false);
  expect(machines.list()).toEqual([laptop]);
  expect(timers.at("machine:m1")).toEqual(new Date(Date.now() + 30_000));
  machines.opened(laptop);
  vi.advanceTimersByTime(30_000);

  expect(timers.at("machine:m1")).toBeUndefined();
  expect(lost).not.toHaveBeenCalled();
});

test("a timer for a machine it never saw still loses that machine", () => {
  const timers = new MemoryTimers();
  const lost = vi.fn();
  new LiveMachines({ timers, lost });
  timers.set("machine:m1", new Date(Date.now() + 1_000));
  timers.set("cron:tick:* * * * *", new Date(Date.now() + 1_000));

  vi.advanceTimersByTime(1_000);

  expect(lost.mock.calls).toEqual([["m1"]]);
});
