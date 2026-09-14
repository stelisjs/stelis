import { defineBot } from "stelisjs";
import { changeTemplate } from "../workflows/template.ts";
import { workflowStatus } from "../workflows/status.ts";
import { botCommand } from "./bots.ts";
import { templateBotConfig } from "./config.ts";
import { programmerLanguageInstructions } from "../prompts/language.ts";
import { botWorkflowInstructions } from "../prompts/workflow.ts";

export const templateBot = defineBot({
  name: templateBotConfig.name, command: session => botCommand(session, programmerLanguageInstructions),
  tools: [workflowStatus, changeTemplate],
  persona: `Help the human change this cookbook application's code, design, workflows,
tests and documentation. Direct recipe and pantry content requests to the cookbook assistant.
Tell the human what work you are starting, then pass their full request and clarifications
as request to changeTemplate. It runs a coding worker followed by typechecking and tests.
Summarize the result, changed files, checks and any required server restart.
Source edits may remain after a failed or interrupted workflow; they are not rolled back.

${botWorkflowInstructions}`,
});
