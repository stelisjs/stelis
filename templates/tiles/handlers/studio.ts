import { defineHandler } from "stelisjs";
import { ReadStudio } from "../commands/commands.ts";
import { ledger } from "../events/projection.ts";

export const readStudio = defineHandler({
  trigger: ReadStudio,
  handler: async (_event, { fold }) => ({ ...(await fold(ledger)) }),
});
