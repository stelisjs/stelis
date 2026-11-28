import { beforeEach, expect, test } from "vitest";
import { page, play } from "stelisjs/testing";
import { NewIssue, OpenIssue } from "../../commands/commands.ts";
import { written } from "../given.ts";

const ISSUES = "Issues";
const CHAT = "Stelis chat";
const LINE = 1;
const EDGE = 8;
const RAIL = 64;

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

const railButton = (name: string) =>
  page().getByRole("button", { name, exact: true });

async function openChat() {
  await railButton("Chat").click();
  await panel(CHAT).waitFor();
}

beforeEach(async () => {
  await openIssueIn(1600);
  await openChat();
});

test("the rail, the chat, the issue list and the opened issue run left to right, the last two as one panel inset from the window", async () => {
  const issues = await boxOf(panel(ISSUES));
  const issue = await boxOf(page().getByRole("main"));
  const chat = await boxOf(panel(CHAT));
  expect(chat.x).toBe(RAIL);
  expect(issues.x).toBe(chat.x + chat.width + LINE);
  expect(issue.x).toBe(issues.x + issues.width + LINE);
  expect(issue.x + issue.width).toBe(1600 - EDGE);
  expect(issues.y).toBe(EDGE);
  expect(issue.y).toBe(EDGE);
  expect(issue.height).toBe(issues.height);
  expect(issue.y + issue.height).toBe(800 - EDGE);
});

test("the sidebar button of the rail hides the chat and shows it again", async () => {
  await railButton("Toggle sidebar").click();
  await panel(CHAT).waitFor({ state: "hidden" });
  expect((await boxOf(panel(ISSUES))).x).toBe(RAIL);
  await railButton("Toggle sidebar").click();
  await panel(CHAT).waitFor();
  expect((await boxOf(panel(ISSUES))).x).toBe(RAIL + 320 + LINE);
});

const chatExpanded = () => railButton("Chat").getAttribute("aria-expanded");

test("the chat is closed after a reload and the issue list takes its place, and the chat option of the rail opens it and closes it again", async () => {
  await page().reload();
  await handle(ISSUES).waitFor();
  expect(await panel(CHAT).isHidden()).toBe(true);
  expect(await chatExpanded()).toBe("false");
  expect((await boxOf(panel(ISSUES))).x).toBe(RAIL);
  await openChat();
  expect(await chatExpanded()).toBe("true");
  expect(await widthOf(CHAT)).toBe(320);
  await railButton("Chat").click();
  await panel(CHAT).waitFor({ state: "hidden" });
  expect(await chatExpanded()).toBe("false");
  expect((await boxOf(panel(ISSUES))).x).toBe(RAIL);
});

test("the Stelis option of the rail opens the Stelis chat", async () => {
  await railButton("Stelis").click();
  await page().getByRole("dialog").waitFor();
});

test("the composer of the issue thread stays at the bottom of the opened draft", async () => {
  await play({
    description: "opens a draft issue",
    when: [NewIssue.create({})],
  });
  const composer = page()
    .getByRole("region", { name: "Issue thread" })
    .getByRole("textbox", { name: "Reply…" });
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
  expect(await widthOf(ISSUES)).toBe(1000 - RAIL - 360 - 320 - 2 * LINE - EDGE);
});

test("the widths are the same after a reload", async () => {
  await drag(ISSUES, 60);
  await drag(CHAT, 80);
  await page().reload();
  await handle(ISSUES).waitFor();
  await openChat();
  expect(await widthOf(ISSUES)).toBe(348);
  expect(await widthOf(CHAT)).toBe(400);
});
