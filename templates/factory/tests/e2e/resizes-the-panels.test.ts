import { beforeEach, expect, test } from "vitest";
import { page, play } from "stelisjs/testing";
import { NewIssue, OpenIssue } from "../../commands/commands.ts";
import { written } from "../given.ts";

const ISSUES = "Issues";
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

const issuesExpanded = () => railButton("Issues").getAttribute("aria-expanded");

beforeEach(async () => {
  await openIssueIn(1600);
});

test("the rail, the issue list and the opened issue run left to right, the last two as one panel inset from the window", async () => {
  const issues = await boxOf(panel(ISSUES));
  const issue = await boxOf(page().getByRole("main"));
  expect(issues.x).toBe(RAIL);
  expect(issue.x).toBe(issues.x + issues.width + LINE);
  expect(issue.x + issue.width).toBe(1600 - EDGE);
  expect(issues.y).toBe(EDGE);
  expect(issue.y).toBe(EDGE);
  expect(issue.height).toBe(issues.height);
  expect(issue.y + issue.height).toBe(800 - EDGE);
});

test("the sidebar button of the rail hides the issue list and shows it again", async () => {
  await railButton("Toggle sidebar").click();
  await panel(ISSUES).waitFor({ state: "hidden" });
  expect((await boxOf(page().getByRole("main"))).x).toBe(RAIL);
  await railButton("Toggle sidebar").click();
  await panel(ISSUES).waitFor();
  expect((await boxOf(page().getByRole("main"))).x).toBe(RAIL + 288 + LINE);
});

test("the issue list is open after a reload, and the issues option of the rail closes it and opens it again", async () => {
  await page().reload();
  await handle(ISSUES).waitFor();
  expect(await issuesExpanded()).toBe("true");
  await railButton("Issues").click();
  await panel(ISSUES).waitFor({ state: "hidden" });
  expect(await issuesExpanded()).toBe("false");
  await railButton("Issues").click();
  await panel(ISSUES).waitFor();
  expect(await issuesExpanded()).toBe("true");
  expect(await widthOf(ISSUES)).toBe(288);
});

test("the composer of the project manager's direct message stays at the bottom of the main panel", async () => {
  await play({
    description: "opens the project manager",
    when: [NewIssue.create({})],
  });
  const composer = page()
    .getByRole("region", { name: "Project manager" })
    .getByRole("textbox", { name: "Message the bot…" });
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

async function expectHeadersInLine() {
  const sidebar = panel(ISSUES);
  const main = page().getByRole("main");
  const [list, issue, listTabs, issueTabs] = await Promise.all([
    boxOf(sidebar.locator("header").first()),
    boxOf(main.locator("header").first()),
    boxOf(sidebar.getByRole("tablist")),
    boxOf(main.getByRole("tablist")),
  ]);
  expect(issue.y).toBe(list.y);
  expect(issue.height).toBe(list.height);
  expect(issueTabs.y).toBe(listTabs.y);
  expect(issueTabs.height).toBe(listTabs.height);
}

test("the headers of the issue list and the opened issue have one top and one height, with their tab rows in line, before and after a resize", async () => {
  await expectHeadersInLine();
  await drag(ISSUES, -88);
  await expectHeadersInLine();
  await page().setViewportSize({ width: 800, height: 800 });
  await expectHeadersInLine();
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

test("a drag leaves the opened issue its minimum width", async () => {
  await page().setViewportSize({ width: 800, height: 800 });
  await drag(ISSUES, 400);
  expect((await boxOf(page().getByRole("main"))).width).toBe(360);
  expect(await widthOf(ISSUES)).toBe(800 - RAIL - 360 - LINE - EDGE);
});

test("the width is the same after a reload", async () => {
  await drag(ISSUES, 60);
  await page().reload();
  await handle(ISSUES).waitFor();
  expect(await widthOf(ISSUES)).toBe(348);
});
