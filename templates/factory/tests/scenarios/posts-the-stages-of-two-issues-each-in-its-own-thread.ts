import type { FakeBot, Scenario, TestStep } from "stelisjs/testing";
import { expect } from "vitest";
import { StartIssue } from "../../commands/commands.ts";
import {
  began,
  chatEntries,
  ran,
  stepStatusesIn,
  withoutSteps,
} from "../entries.ts";
import { threadOf, writtenWithThread } from "../given.ts";
import { message } from "../sessions.ts";
import type { Script } from "../steps.ts";

const scenario = "implement-simplify";

export const steps: Script = (step: TestStep) =>
  step.handler === "stelis.RunAgentSession"
    ? new Promise<Record<string, unknown>>(() => {})
    : { exitCode: 0, output: "" };

export const bot: FakeBot = async (session) => {
  await session.tool(StartIssue, { issueNum: 1, scenario });
  await session.tool(StartIssue, { issueNum: 2, scenario });
  await session.say("Started both.");
};

export default {
  description:
    "posts the stage updates of two issues started from the root chat each in its own thread, and none at its top level",
  given: writtenWithThread(1, 2),
  when: [message("Start issues 1 and 2.")],
} satisfies Scenario;

const inThread = (issueNum: number) =>
  withoutSteps(chatEntries()).filter(
    ({ threadId }) => threadId === threadOf(issueNum).threadId,
  );

export function expectAnswers() {
  expect(chatEntries().filter(({ threadId }) => !threadId)).toMatchObject([
    { id: threadOf(1).threadId, from: "bot", text: "Issue #1" },
    { id: threadOf(2).threadId, from: "bot", text: "Issue #2" },
    { from: "user", text: "Start issues 1 and 2." },
    { from: "tool", tool: { status: "done" } },
    { from: "tool", tool: { status: "done" } },
    { from: "bot", text: "Started both." },
  ]);
  for (const issueNum of [1, 2]) {
    expect(inThread(issueNum)).toMatchObject([
      ...ran(issueNum, "Setup", "succeeded"),
      ...began(issueNum, "Implement"),
    ]);
    expect(stepStatusesIn(issueNum)).toEqual(["done", "running"]);
  }
}
