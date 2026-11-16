import { readFileSync } from "node:fs";
import { defineSessionType } from "stelisjs";
import { GetIssue, UpsertPlan } from "../commands/commands.ts";
import { promptFile } from "../prompts.ts";
import { LOG_DIR } from "../workshop.ts";

export const SESSION_TOOLS = [GetIssue, UpsertPlan];

const sessionType = (id: string, name: string, prompt?: string) =>
  defineSessionType({
    id,
    name,
    prompt: prompt === undefined ? "" : readFileSync(promptFile(prompt), "utf8"),
    tools: SESSION_TOOLS,
    flags: ["--add-dir", LOG_DIR],
  });

export const sessionTypes = {
  plan: sessionType("plan", "Plan issue", "planPrompt"),
  implement: sessionType("implement", "Implement issue", "implementPrompt"),
  implementPlan: sessionType("implementPlan", "Implement plan", "implementPlanPrompt"),
  review: sessionType("review", "Review", "reviewPrompt"),
  reviewPlan: sessionType("reviewPlan", "Review against plan", "reviewPlanPrompt"),
  commit: sessionType("commit", "Commit and rebase", "commitPrompt"),
  session: sessionType("session", "Session"),
};

export type SessionTypeName = keyof typeof sessionTypes;

export const isSessionTypeName = (name: string): name is SessionTypeName =>
  Object.hasOwn(sessionTypes, name);

export function sessionTypeNamed(name: string) {
  if (!isSessionTypeName(name)) {
    throw new Error(`There is no session type "${name}" in sessions/sessionTypes.ts.`);
  }
  return sessionTypes[name];
}
