import type { Locator } from "playwright-core";
import { expect, test } from "vitest";
import { bots, page } from "stelisjs/testing";
import { projectManager } from "../../bots/projectManager.ts";

const TOP_EDGE = 24;

const chat = () =>
  page().getByRole("region", { name: "Project manager", exact: true });

const log = () => chat().getByRole("log");

const said = (text: string) => log().getByText(text, { exact: true });

const marker = () =>
  log().getByRole("separator", { name: "New session from here" });

async function openChat() {
  await page().getByRole("button", { name: "New issue", exact: true }).click();
  await chat().waitFor();
}

async function say(text: string, answers: number) {
  const composer = chat().getByRole("textbox", { name: "Message the bot…" });
  await composer.fill(text);
  await composer.press("Enter");
  await said("Done.")
    .nth(answers - 1)
    .waitFor();
}

async function inView(mark: Locator) {
  const view = (await log().boundingBox())!;
  const box = (await mark.boundingBox())!;
  return { top: box.y - view.y, bottom: box.y + box.height - view.y };
}

async function expectMarkerAtTheTop() {
  await expect
    .poll(async () => (await inView(said("Done.").first())).bottom)
    .toBeLessThanOrEqual(0);
  const { top } = await inView(marker());
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(TOP_EDGE);
}

async function expectInOrder(marks: Locator[]) {
  const tops = [];
  for (const mark of marks) {
    tops.push((await inView(mark)).top);
  }
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  expect(new Set(tops).size).toBe(marks.length);
}

test("New session puts its marker at the top of the project manager's direct message, keeps the earlier messages above it and the later ones below, and a reload leaves it there", async () => {
  bots({ [projectManager.id]: (session) => session.say("Done.") });
  await openChat();
  await say("Add a log.", 1);

  await chat().getByRole("button", { name: "Add to message" }).click();
  await page().getByRole("menuitem", { name: "New session" }).click();
  await marker().waitFor();
  await expectMarkerAtTheTop();

  await log().evaluate((messages) => messages.scrollTo({ top: 0 }));
  const earlier = [said("Add a log."), said("Done.").first()];
  expect((await inView(earlier[0]!)).top).toBeGreaterThanOrEqual(0);
  await expectInOrder([...earlier, marker()]);

  await say("Add a test.", 2);
  const session = [marker(), said("Add a test."), said("Done.").last()];
  await expectMarkerAtTheTop();
  await expectInOrder([...earlier, ...session]);

  await page().reload();
  await chat().waitFor();
  await marker().waitFor();
  await expectMarkerAtTheTop();
  await expectInOrder([...earlier, ...session]);
});
