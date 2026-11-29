import { expect, test } from "vitest";
import { bots, dispatch, page, play, steps, uiState } from "stelisjs/testing";
import { projectManager } from "../../bots/projectManager.ts";
import { ListIssues, OpenIssue, StartIssue } from "../../commands/commands.ts";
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

const stepsBox = () => page().getByRole("complementary", { name: "Steps" });

async function say(text: string, answers: number) {
  const composer = thread().getByRole("textbox", { name: "Reply…" });
  await composer.fill(text);
  await composer.press("Enter");
  await said("Done.")
    .nth(answers - 1)
    .waitFor();
}

async function openIssue() {
  bots({ [projectManager.id]: (session) => session.say("Done.") });
  await play({
    description: "opens a written issue",
    given: writtenWithThread(issueNum),
    when: [OpenIssue.create({ issueNum })],
  });
}

async function openAndAsk() {
  await openIssue();
  await say("Start it.", 1);
}

test("an issue that ran stages shows its card, its run groups and its messages in the order they came, and is approved from the group that waits", async () => {
  steps(passing());
  await openIssue();
  await dispatch(StartIssue, { issueNum, scenario: "implement-simplify" });
  await card("Commit").getByRole("button", { name: "Approve" }).waitFor();
  await say("Is it ready?", 1);

  const marks = [
    card("Issue"),
    ...STAGES.map((stage) => card(stage)),
    said("Is it ready?"),
    said("Done."),
  ];
  const tops = [];
  for (const mark of marks) {
    tops.push((await mark.boundingBox())!.y);
  }
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  expect(new Set(tops).size).toBe(marks.length);
  expect(await said("Setup succeeded").count()).toBe(0);
  expect(
    await page().evaluate(
      () => document.documentElement.scrollHeight <= innerHeight,
    ),
  ).toBe(true);

  await card("Commit").getByRole("button", { name: "Approve" }).click();
  await card("Merge").waitFor();
  await stepsBox().getByRole("img", { name: "done" }).nth(7).waitFor();
  const state = await uiState<State>();
  expect(state.issues[issueNum]?.status).toBe("merged");
});

test("the steps box scrolls in the same area as the timeline, at its right, and stays at the top while a long timeline scrolls", async () => {
  await page().setViewportSize({ width: 1600, height: 480 });
  steps(passing());
  await openAndAsk();
  await dispatch(StartIssue, { issueNum, scenario: "implement-simplify" });
  await card("Commit").getByRole("button", { name: "Approve" }).waitFor();

  const scrolled = (top: number) =>
    thread()
      .getByRole("log")
      .evaluate((log, to) => {
        const scroller = log.parentElement!;
        scroller.scrollTo({ top: to });
        return scroller.scrollTop;
      }, top);
  expect(await scrolled(0)).toBe(0);
  const area = (await thread().boundingBox())!;
  const issue = (await card("Issue").boundingBox())!;
  const box = (await stepsBox().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(issue.x + issue.width);
  expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
  expect(box.y - area.y).toBeLessThan(4);

  expect(await scrolled(100_000)).toBeGreaterThan(0);
  expect((await card("Issue").boundingBox())!.y).toBeLessThan(issue.y);
  expect(await stepsBox().boundingBox()).toEqual(box);
  expect(await stepsBox().getByText("Steps (8)").isVisible()).toBe(true);
});

test("a developer's message is a bubble on the right of the thread, the bot's answer plain text on the left, and neither shows a time", async () => {
  await openAndAsk();

  const area = (await thread().boundingBox())!;
  const middle = area.x + area.width / 2;
  const asked = said("Start it.").locator("..");
  const answered = said("Done.").locator("..");
  const look = (shown: typeof asked) =>
    shown.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.backgroundColor, style.borderTopWidth];
    });
  expect((await asked.boundingBox())!.x).toBeGreaterThan(middle);
  const answer = (await answered.boundingBox())!;
  expect(answer.x + answer.width).toBeLessThan(middle);
  expect(await look(asked)).not.toEqual(["rgba(0, 0, 0, 0)", "0px"]);
  expect(await look(answered)).toEqual(["rgba(0, 0, 0, 0)", "0px"]);
  expect(await thread().locator("time").count()).toBe(0);
});

test("the tool line of a bot's answer sits on the right of the thread and opens in place to its tool lines on the right", async () => {
  bots({
    [projectManager.id]: async (session) => {
      await session.tool(ListIssues, {});
      await session.say("Done.");
    },
  });
  await play({
    description: "opens a written issue",
    given: writtenWithThread(issueNum),
    when: [OpenIssue.create({ issueNum })],
  });
  await say("What is open?", 1);

  const area = (await thread().boundingBox())!;
  const middle = area.x + area.width / 2;
  const summary = said("Ran 1 tool");
  await summary.waitFor();
  expect((await summary.boundingBox())!.x).toBeGreaterThan(middle);

  await summary.click();
  const line = said("Ran ListIssues");
  await line.waitFor({ state: "visible" });
  const opened = (await line.boundingBox())!;
  expect(opened.x).toBeGreaterThan(middle);
  expect(opened.y).toBeGreaterThan((await summary.boundingBox())!.y);
});

test("the bot's answer starts at the same x as the text of the stage updates", async () => {
  steps(passing());
  await openIssue();
  await dispatch(StartIssue, { issueNum, scenario: "implement-simplify" });
  const update = card("Setup").locator('[data-slot="trace-title"]').first();
  await update.waitFor();
  await say("Is it ready?", 1);

  const answer = (await said("Done.").boundingBox())!;
  expect(answer.x).toBeCloseTo((await update.boundingBox())!.x, 0);
});
