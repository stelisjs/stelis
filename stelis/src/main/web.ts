import { UiHost, type ServedUi } from "../adapters/http/ui-host.js";
import type { Machines } from "../core/runs/services/machines.js";
import type { StepExecutor } from "../core/runs/definitions/reaction.js";
import { remoteTerminals } from "../core/runs/services/remote-terminals.js";
import type { SessionTerminals } from "../core/runs/services/terminals.js";
import type { Base } from "./base.js";

export const noSteps: StepExecutor = {
  run: () =>
    Promise.reject(new Error("This process runs no group with a handler from defineRunHandler.")),
  kill: () => Promise.resolve(),
};

export function webTerminals(base: Base, machines: Machines): SessionTerminals {
  const { signals, warn } = base;
  if (signals === undefined) {
    throw new Error("The API process needs signals to reach its machines.");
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
