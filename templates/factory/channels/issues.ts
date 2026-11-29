import { defineChannel } from "stelisjs";
import { issueRouter } from "../bots/issueRouter.ts";
import { projectManager } from "../bots/projectManager.ts";

export const issuesChannel = defineChannel({
  id: "issues",
  name: "Issues",
  bots: [
    { bot: projectManager, notify: "all" },
    { bot: issueRouter, notify: "mentions" },
  ],
});
