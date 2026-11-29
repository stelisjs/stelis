import { defineChannel } from "stelisjs";
import { ISSUES_CHANNEL } from "../events/schema.ts";
import { issueRouter } from "../bots/issueRouter.ts";
import { projectManager } from "../bots/projectManager.ts";

export const issuesChannel = defineChannel({
  id: ISSUES_CHANNEL,
  name: "Issues",
  bots: [
    { bot: projectManager, notify: "all" },
    { bot: issueRouter, notify: "mentions" },
  ],
});
