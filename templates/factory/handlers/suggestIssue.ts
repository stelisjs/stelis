import { defineHandler } from "stelisjs";
import { SuggestIssue } from "../commands/commands.ts";

export default defineHandler({
  trigger: SuggestIssue,
  handler: async () => {},
});
