import { ClaudeTranscripts } from "../adapters/fs/claude-transcripts.js";
import { PtyProcessHost } from "../adapters/pty/pty-process-host.js";
import type { MachineIdentity } from "../core/runs/services/command-claims.js";
import { executeCliCommandHandler } from "../core/runs/handlers/execute-cli-command.js";
import type { Machines } from "../core/runs/services/machines.js";
import type { HandlerDef } from "../core/runs/definitions/reaction.js";
import { publishTerminals } from "../core/runs/services/remote-terminals.js";
import { StepHost } from "../core/runs/services/step-host.js";
import type { SessionTerminals } from "../core/runs/services/terminals.js";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../core/sessions/handlers/session-handlers.js";
import { SessionLauncher } from "../core/sessions/services/session-launcher.js";
import { RunStarted, StepExited } from "../core/system/events/stelis-events.js";
import { STEP_RUN_TYPE } from "../core/system/definitions/stelis-runs.js";
import type { Base } from "./base.js";

export interface MachineSide {
  stepHost: StepHost;
  launcher: SessionLauncher;
  handlers: HandlerDef[];
}

export function machineSide(base: Base, identity: MachineIdentity | undefined): MachineSide {
  const { cwd, log, runBoard, runService, runLogRecorder, sessionTypes, warn } = base;
  const stepHost = new StepHost({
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
  const launcher = new SessionLauncher({
    log,
    types: sessionTypes,
    runs: runBoard,
    titles: new ClaudeTranscripts(),
  });
  base.defer(() => launcher.stop());
  return {
    stepHost,
    launcher,
    handlers: [
      executeCliCommandHandler,
      runAgentSessionHandler(launcher),
      readSessionTitleHandler(launcher),
    ],
  };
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
    throw new Error("A machine process needs signals to reach the web process.");
  }
  base.defer(publishTerminals(signals, terminals, { warn }));
  await machines.announce(identity, terminals, onLost);
}
