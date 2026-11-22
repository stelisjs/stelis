import { readFileSync } from "node:fs";
import { defineSessionType } from "stelisjs";
import {
  AddSlide,
  DeleteSlide,
  GetIssue,
  GetSlides,
  UpdateSlide,
  UpsertMarkdown,
  UpsertPlan,
  WriteIssueTitle,
} from "../commands/commands.ts";
import { promptFile } from "../prompts.ts";

export const SESSION_TOOLS = [GetIssue, UpsertPlan];

export const SKETCH_TOOLS = [GetSlides, AddSlide, UpdateSlide, DeleteSlide];

export const MARKDOWN_TOOLS = [UpsertMarkdown];

const sessionType = (id: string, prompt?: string) =>
  defineSessionType({
    id,
    prompt:
      prompt === undefined ? "" : readFileSync(promptFile(prompt), "utf8"),
    tools: SESSION_TOOLS,
  });

export const sessionTypes = {
  plan: sessionType("plan", "planPrompt"),
  sketch: defineSessionType({
    id: "sketch",
    prompt: readFileSync(promptFile("sketchPrompt"), "utf8"),
    model: "opus",
    tools: [...SESSION_TOOLS, ...SKETCH_TOOLS],
  }),
  markdown: defineSessionType({
    id: "markdown",
    prompt: readFileSync(promptFile("markdownPrompt"), "utf8"),
    tools: [GetIssue, ...MARKDOWN_TOOLS],
  }),
  implement: sessionType("implement", "implementPrompt"),
  implementPlan: sessionType("implementPlan", "implementPlanPrompt"),
  review: sessionType("review", "reviewPrompt"),
  reviewPlan: sessionType("reviewPlan", "reviewPlanPrompt"),
  commit: sessionType("commit", "commitPrompt"),
  screenshots: sessionType("screenshots", "screenshotsPrompt"),
  session: sessionType("session"),
};

export const titleSession = defineSessionType({
  id: "title",
  prompt: readFileSync(promptFile("titlePrompt"), "utf8"),
  model: "haiku",
  effort: "medium",
  permissionMode: "dontAsk",
  tools: [WriteIssueTitle],
});

export type SessionTypeName = keyof typeof sessionTypes;

export const isSessionTypeName = (name: string): name is SessionTypeName =>
  Object.hasOwn(sessionTypes, name);

export function sessionTypeNamed(name: string) {
  if (!isSessionTypeName(name)) {
    throw new Error(
      `There is no session type "${name}" in sessions/sessionTypes.ts.`,
    );
  }
  return sessionTypes[name];
}
