import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  ExecuteCliCommand,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const Rebase = command(
  "Rebase",
  z.object({ repo: z.string(), branch: z.string() }),
);
const BranchRebased = event(
  "BranchRebased",
  z.object({ repo: z.string(), branch: z.string(), sha: z.string() }),
);

const RunSucceeded = event("RunSucceeded", z.object({ note: z.string() }));

const rebase = defineHandler({
  trigger: Rebase,
  handler: async (requested, { sendCommand, emit }) => {
    const ran = await sendCommand(
      ExecuteCliCommand.create({ command: "sleep 600" }),
    );
    const rebased = ran.result;
    if (rebased?.exitCode === 0) {
      await emit(
        BranchRebased.create({
          ...requested.payload,
          sha: rebased.output.trim(),
        }),
      );
    }
  },
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { BranchRebased, RunSucceeded },
  commands: { Rebase },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    rebase,
  ],
} satisfies StelisConfig;
