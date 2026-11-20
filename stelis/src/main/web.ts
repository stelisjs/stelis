import { UiHost, type ServedUi } from "../adapters/http/ui-host.js";
import type { CommandDef } from "../core/events/command.js";
import type { Machines } from "../core/runs/machines.js";
import { defineHandler, type HandlerDef, type StepExecutor } from "../core/runs/reaction.js";
import { remoteTerminals } from "../core/runs/remote-terminals.js";
import type { SessionTerminals } from "../core/runs/terminals.js";
import {
  ExecuteCliCommand,
  ReadSessionTitle,
  RunAgentSession,
} from "../core/system/stelis-events.js";
import type { Base } from "./base.js";

const ON_A_MACHINE = "This process serves the web; steps run on a machine process.";

export const noSteps: StepExecutor = {
  run: () => Promise.reject(new Error(ON_A_MACHINE)),
  kill: () => Promise.resolve(),
};

export function machinePlaceholders(): HandlerDef[] {
  return [ExecuteCliCommand, RunAgentSession, ReadSessionTitle].map((trigger: CommandDef) =>
    defineHandler({
      trigger,
      runsOn: "machine",
      handler: () => Promise.reject(new Error(ON_A_MACHINE)),
    }),
  );
}

export function webTerminals(base: Base, machines: Machines): SessionTerminals {
  const { signals, warn } = base;
  if (signals === undefined) {
    throw new Error("A web process needs signals to reach its machines.");
  }
  const terminals = remoteTerminals(signals, machines, { warn });
  base.defer(() => terminals.close());
  return terminals;
}

export async function startUis(base: Base, stelisUrl: string): Promise<readonly ServedUi[]> {
  const uiHost = new UiHost({
    uis: base.config.ui,
    projectRoot: base.cwd,
    stelisUrl,
    warn: base.warn,
  });
  const uis = await uiHost.start();
  base.defer(async () => await uiHost.stop());
  return uis;
}
