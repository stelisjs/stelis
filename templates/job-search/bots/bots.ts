import { BotCreated } from "stelisjs/events";
import { defineBotTemplate } from "stelisjs/bots/claude";
import * as commands from "../commands/commands.ts";
import { ASSISTANT } from "../events/schema.ts";

const NOTICES = [
  "A system message in your direct message tells you about a stage of a workflow run.",
  "When the stage asked something, answer it with `answerStage` if the job's files or the user's earlier messages hold the answer. If they do not, ask the user for it, then pass the user's answer on with `answerStage`.",
  "When the stage failed, tell the user which stage failed and why. If you can fix the cause, fix it and start the workflow again once, with `StartApplication` for a job, `RunSearches` for the searches or `ReadCv` for the CV.",
].join(" ");

const SKILLS = "When a message names a skill, do the work with that skill.";

export const assistant = defineBotTemplate({
  name: "assistant",
  model: "opus",
  effort: "medium",
  allowedTools: ["Bash(typst:*)"],
  tools: [
    commands.AddJobAd,
    commands.SearchJobAds,
    commands.ListSearches,
    commands.ListUncheckedJobAds,
    commands.GetJobAd,
    commands.CheckJobAd,
    commands.StartApplication,
    commands.RunSearches,
    commands.ReadCv,
  ],
  instructions: [
    "You help one person with a job search: you find job ads, research jobs and write CVs.",
    SKILLS,
    NOTICES,
  ].join("\n\n"),
});

export const seededBots = [
  BotCreated.create({
    id: ASSISTANT,
    name: "Assistant",
    template: assistant.name,
    config: { model: "opus", effort: "medium" },
    avatar: "attentive-hexagon",
  }),
];
