import { beforeEach, expect, test } from "vite-plus/test";
import type { RouterState, StoredRouterState } from "../ports/router-state.js";

const stored: StoredRouterState = {
  position: 12,
  entryId: "entry-12",
  waitsForClaim: ["Build"],
  commands: [
    {
      command: {
        id: "command-3",
        kind: "command",
        type: "Build",
        payload: { target: "app" },
        correlationId: "command-3",
        origin: "test",
        timestamp: new Date("2026-01-01T12:00:00.000Z"),
        position: 3,
        streamId: "$all",
      },
      claimedBy: { machineId: "m-1", machine: "a" },
      runIds: ["run-1"],
    },
  ],
  instances: [{ processManagerId: "pm-1", name: "tidy", startedAtPosition: 5 }],
  cronTicks: { "cron:tidy:* * * * *": "2026-01-01T12:01:00.000Z" },
};

export function routerStateContract(
  open: () => RouterState | Promise<RouterState>,
): void {
  let state: RouterState;

  beforeEach(async () => {
    state = await open();
  });

  test("loads nothing before the first save", async () => {
    expect(await state.load()).toBeUndefined();
  });

  test("loads what was saved, with the command's timestamp as a date", async () => {
    await state.save(stored);
    expect(await state.load()).toEqual(stored);
  });

  test("a save replaces the one before it", async () => {
    await state.save(stored);
    await state.save({
      ...stored,
      position: 13,
      entryId: "entry-13",
      commands: [],
    });
    expect(await state.load()).toMatchObject({
      position: 13,
      entryId: "entry-13",
      commands: [],
    });
  });
}
