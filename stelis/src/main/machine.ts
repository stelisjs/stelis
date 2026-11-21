import { PtyProcessHost } from "../adapters/pty/pty-process-host.js";
import type { MachineIdentity } from "../core/runs/services/command-claims.js";
import type { Machines } from "../core/runs/services/machines.js";
import { publishTerminals } from "../core/runs/services/remote-terminals.js";
import { StepHost } from "../core/runs/services/step-host.js";
import type { SessionTerminals } from "../core/runs/services/terminals.js";
import { RunStarted, StepExited } from "../core/system/events/stelis-events.js";
import { STEP_RUN_TYPE } from "../core/system/definitions/stelis-runs.js";
import type { Base } from "./base.js";

export function createStepHost(base: Base, identity: MachineIdentity | undefined): StepHost {
  const { cwd, log, runBoard, runService, runLogRecorder, warn } = base;
  return new StepHost({
    processes: new PtyProcessHost({ projectRoot: cwd, configKey: "handlers" }),
    runBoard,
    stepLog: {
      started: async ({ runId, tags }, lineage) => {
        await log.append(
          RunStarted.create({ runId, runType: STEP_RUN_TYPE, tags: { ...tags }, ...identity }),
          {
            origin: lineage.origin,
            runId,
            causationId: lineage.causationId,
            correlationId: lineage.correlationId,
          },
        );
      },
      exited: async ({ runId, exitCode }, lineage) => {
        await log.append(StepExited.create({ runId, exitCode }), {
          origin: lineage.origin,
          runId,
          causationId: lineage.causationId,
          correlationId: lineage.correlationId,
        });
      },
      succeeded: async (runId, data) => {
        await runService.succeed(runId, data);
      },
      failed: async (runId, data) => {
        await runService.fail(runId, data);
      },
    },
    waitForOutcome: (runId, options) => runService.waitForOutcome(runId, options),
    recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
    sweep: identity === undefined,
    warn,
  });
}

export async function announceMachine(
  base: Base,
  machines: Machines,
  identity: MachineIdentity,
  terminals: SessionTerminals,
  onLost: () => void,
): Promise<void> {
  const { signals, warn } = base;
  if (signals === undefined) {
    throw new Error("A machine needs signals to reach the API process.");
  }
  base.defer(publishTerminals(signals, terminals, { warn }));
  await machines.announce(identity, terminals, onLost);
}
