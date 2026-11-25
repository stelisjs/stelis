import { beforeEach, expect, test } from "vitest";
import { page, play } from "stelisjs/testing";
import { NewIssue, OpenIssue } from "../../commands/commands.ts";
import { written } from "../given.ts";

const ISSUES = "Issues";
const CHAT = "Stelis chat";
const LINE = 1;
const EDGE = 8;

const panel = (name: string) =>
  page().getByRole("complementary", { name, exact: true });

const handle = (name: string) =>
  page().getByRole("separator", { name: `Resize ${name}` });

async function boxOf(area: ReturnType<typeof panel>) {
  const box = await area.boundingBox();
  return box!;
}

const widthOf = async (name: string) => (await boxOf(panel(name))).width;

async function drag(name: string, by: number) {
  const { x, y, height } = await boxOf(handle(name));
  await page().mouse.move(x, y + height / 2);
  await page().mouse.down();
  await page().mouse.move(x + by, y + height / 2, { steps: 4 });
  await page().mouse.up();
}

async function openIssueIn(width: number) {
  await page().setViewportSize({ width, height: 800 });
  await play({
    description: "opens an issue",
    given: written(1),
    when: [OpenIssue.create({ issueNum: 1 })],
  });
  await handle(ISSUES).waitFor();
}

beforeEach(() => openIssueIn(1600));

test("the chat, the issue list and the opened issue run left to right, the last two as one panel inset from the window", async () => {
  const issues = await boxOf(panel(ISSUES));
  const issue = await boxOf(page().getByRole("main"));
  const chat = await boxOf(panel(CHAT));
  expect(chat.x).toBe(0);
  expect(issues.x).toBe(chat.width + LINE);
  expect(issue.x).toBe(issues.x + issues.width + LINE);
  expect(issue.x + issue.width).toBe(1600 - EDGE);
  expect(issues.y).toBe(EDGE);
  expect(issue.y).toBe(EDGE);
  expect(issue.height).toBe(issues.height);
});

test("the composer of the issue thread stays at the bottom of the opened issue", async () => {
  await play({
    description: "opens a new issue with its thread",
    when: [NewIssue.create({})],
  });
  const composer = page()
    .getByRole("region", { name: "Issue thread" })
    .getByRole("textbox");
  await composer.waitFor();
  const issue = await boxOf(page().getByRole("main"));
  const { y, height } = await boxOf(composer);
  const below = issue.y + issue.height - (y + height);
  expect(below).toBeGreaterThanOrEqual(0);
  expect(below).toBeLessThan(24);
});

test("the issue list stays beside an empty state when no issue is opened", async () => {
  await page().getByRole("button", { name: "Close", exact: true }).click();
  await page().getByText("No issue opened").waitFor();
  expect(await widthOf(ISSUES)).toBe(288);
  const issue = await boxOf(page().getByRole("main"));
  expect(issue.x + issue.width).toBe(1600 - EDGE);
});

test("dragging its handle resizes the issue list between its limits", async () => {
  expect(await widthOf(ISSUES)).toBe(288);
  await drag(ISSUES, 60);
  expect(await widthOf(ISSUES)).toBe(348);
  await drag(ISSUES, -300);
  expect(await widthOf(ISSUES)).toBe(200);
  await drag(ISSUES, 600);
  expect(await widthOf(ISSUES)).toBe(480);
});

test("dragging its handle resizes the chat between its limits", async () => {
  expect(await widthOf(CHAT)).toBe(320);
  await drag(CHAT, 80);
  expect(await widthOf(CHAT)).toBe(400);
  await drag(CHAT, -300);
  expect(await widthOf(CHAT)).toBe(280);
  await drag(CHAT, 700);
  expect(await widthOf(CHAT)).toBe(640);
});

test("a drag leaves the opened issue its minimum width", async () => {
  await page().setViewportSize({ width: 1000, height: 800 });
  await drag(ISSUES, 400);
  expect((await boxOf(page().getByRole("main"))).width).toBe(360);
  expect(await widthOf(ISSUES)).toBe(1000 - 360 - 320 - 2 * LINE - EDGE);
});

test("the widths are the same after a reload", async () => {
  await drag(ISSUES, 60);
  await drag(CHAT, 80);
  await page().reload();
  await handle(ISSUES).waitFor();
  expect(await widthOf(ISSUES)).toBe(348);
  expect(await widthOf(CHAT)).toBe(400);
});
