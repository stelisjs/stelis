import { z } from "zod";
import { local } from "../../../src/core/config/definitions/api.ts";
import type { StelisConfig } from "../../../src/core/config/services/config.ts";
import { command } from "../../../src/core/eventsourcing/definitions/command.ts";
import { event } from "../../../src/core/eventsourcing/definitions/event.ts";
import { projection } from "../../../src/core/eventsourcing/definitions/projection.ts";
import { cron } from "../../../src/core/runs/definitions/cron.ts";
import {
  defineHandler,
  defineProcessManager,
} from "../../../src/core/runs/definitions/reaction.ts";
import { ReadUserRole } from "../../../src/core/system/commands/stelis-commands.ts";
import { machineHandlers } from "./machine-handlers.ts";

export const RequestSample = command(
  "RequestSample",
  z.object({ tile: z.string() }),
);
export const Build = command("Build", z.object({ tile: z.string() }));
export const SampleRequested = event(
  "SampleRequested",
  z.object({ tile: z.string() }),
);
export const Built = event("Built", z.object({ tile: z.string() }));

export const TileGlazed = event(
  "TileGlazed",
  z.object({ tile: z.string(), finish: z.string() }),
  {
    version: 2,
    upcast: { 1: (payload) => ({ ...(payload as object), finish: "matte" }) },
  },
);

export const SAMPLES_UI = "src/samples/main.tsx";

const samples = projection([SampleRequested], {
  initial: () => [] as string[],
  reduce: (tiles, entry) =>
    SampleRequested.is(entry) ? [...tiles, entry.payload.tile] : tiles,
});

export default {
  api: local(),
  events: { SampleRequested, Built, TileGlazed },
  commands: { RequestSample, Build },
  roles: { customer: [RequestSample, SampleRequested] },
  ui: [{ port: 4400, entrypoint: SAMPLES_UI, snapshots: { samples } }],
  groups: {
    server: {
      handlers: [
        defineHandler({
          trigger: RequestSample,
          handler: async ({ payload }, { emit }) => {
            await emit(SampleRequested.create(payload));
          },
        }),
        defineHandler({
          trigger: ReadUserRole,
          handler: async ({ payload }) =>
            payload.headers["x-role"] === "customer"
              ? { role: "customer" }
              : {},
        }),
      ],
      processManagers: {
        tick: defineProcessManager({
          trigger: cron("0 0 1 1 *"),
          handler: async () => {},
        }),
      },
    },
    myMac: {
      handlers: [
        ...machineHandlers,
        defineHandler({
          trigger: Build,
          handler: async ({ payload }, { emit }) => {
            await emit(Built.create(payload));
          },
        }),
      ],
    },
  },
} satisfies StelisConfig;
