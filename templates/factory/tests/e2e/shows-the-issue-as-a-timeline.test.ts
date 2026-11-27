import { expect, test } from "vitest";
import { bots, dispatch, page, play, steps, uiState } from "stelisjs/testing";
import { stelisBot } from "../../bots/stelis.ts";
import { OpenIssue, StartIssue } from "../../commands/commands.ts";
import type { State } from "../../ui/factory/state.ts";
import { writtenWithThread } from "../given.ts";
import { passing } from "../steps.ts";

const issueNum = 1;
const STAGES = [
  "Setup",
  "Implement",
  "Simplify",
  "Format",
  "Lint",
  "Test",
  "Commit",
];

const thread = () => page().getByRole("region", { name: "Issue thread" });

const card = (name: string) =>
  thread().getByRole("region", { name, exact: true });

const said = (text: string) => thread().getByText(text, { exact: true });

async function say(text: string, answers: number) {
  const composer = thread().getByRole("textbox", { name: "Reply…" });
  await composer.fill(text);
  await composer.press("Enter");
  await said("Done.")
    .nth(answers - 1)
    .waitFor();
}

async function openAndAsk() {
  bots({ [stelisBot.id]: (session) => session.say("Done.") });
  await play({
    description: "opens a written issue",
    given: writtenWithThread(issueNum),
    when: [OpenIssue.create({ issueNum })],
  });
  await say("Start it.", 1);
}

test("an issue that ran stages shows its cards and its messages in the order they came, and is approved from the card that waits", async () => {
  steps(passing());
  await openAndAsk();
  await dispatch(StartIssue, { issueNum, scenario: "implement-simplify" });
  await card("Commit").waitFor();
  await say("Is it ready?", 2);

  const marks = [
    card("Issue"),
    said("Start it."),
    said("Done.").first(),
    ...STAGES.flatMap((stage) => [
      card(stage),
      said(
        stage === "Commit"
          ? "Commit succeeded, waiting for your approval"
          : `${stage} succeeded`,
      ),
    ]),
    said("Is it ready?"),
    said("Done.").last(),
  ];
  const tops = [];
  for (const mark of marks) {
    tops.push((await mark.boundingBox())!.y);
  }
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  expect(new Set(tops).size).toBe(marks.length);

  const header = (name: string) =>
    card(name).getByRole("button", { expanded: true });
  expect(await header("Commit").count()).toBe(1);
  expect(await header("Test").count()).toBe(0);
  expect(
    await page().evaluate(
      () => document.documentElement.scrollHeight <= innerHeight,
    ),
  ).toBe(true);

  await card("Commit").getByRole("button", { name: "Approve" }).click();
  await card("Merge").waitFor();
  await said("Merge succeeded").waitFor();
  const state = await uiState<State>();
  expect(state.issues[issueNum]?.status).toBe("merged");
});

test("a developer's message sits on the right of the thread and the bot's answer on the left", async () => {
  await openAndAsk();

  const area = (await thread().boundingBox())!;
  const middle = area.x + area.width / 2;
  const asked = (await said("Start it.").boundingBox())!;
  const answered = (await said("Done.").boundingBox())!;
  expect(asked.x).toBeGreaterThan(middle);
  expect(answered.x + answered.width).toBeLessThan(middle);
});
