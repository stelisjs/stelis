import { defineHandler } from "stelisjs";
import { CheckTrunk } from "../commands/commands.ts";
import { TrunkMoved } from "../events/events.ts";
import { issues } from "../events/projection.ts";
import { revParse } from "../git/git.ts";
import { workshop } from "../project.config.ts";

export const checkTrunk = defineHandler({
  trigger: CheckTrunk,
  handler: async (_, { getState, emit }) => {
    const sha = await revParse(workshop.target, workshop.mainBranch);
    if ((await getState(issues)).trunk !== sha) await emit(TrunkMoved.create({ sha }));
  },
});
