import { expect, test } from "vitest";
import { bots, page } from "stelisjs/testing";
import { issueRouter } from "../../bots/issueRouter.ts";
import { projectManager } from "../../bots/projectManager.ts";

test("The chat UI shows the Stelis chat filling the page with no launcher, dialog or factory, project-manager answers in the Issues channel and issue-router in its direct message", async () => {
  bots({
    [projectManager.id]: (session) => session.say("Done."),
    [issueRouter.id]: (session) => session.say("Routed."),
  });
  await page().setViewportSize({ width: 1400, height: 900 });
  const chat = page().getByRole("main");
  await chat.getByRole("navigation", { name: "Stelis" }).waitFor();
  expect(await chat.boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: 1400,
    height: 900,
  });
  expect(
    await page()
      .getByRole("button", { name: /open chat/ })
      .count(),
  ).toBe(0);
  expect(await page().getByRole("dialog").count()).toBe(0);
  expect(await page().getByRole("button", { name: "close chat" }).count()).toBe(
    0,
  );
  expect(
    await page().getByRole("navigation", { name: "Factory" }).count(),
  ).toBe(0);
  expect(
    await page().getByRole("complementary", { name: "Issues" }).count(),
  ).toBe(0);

  const channels = chat.getByRole("region", { name: "Channels" });
  const direct = chat.getByRole("region", { name: "Direct messages" });
  const issues = channels.getByRole("button", { name: /Issues/ });
  await issues.waitFor();
  expect(await issues.textContent()).toContain("Project manager, Issue router");
  await direct.getByRole("button", { name: /Issue router/ }).waitFor();
  expect(
    await direct.getByRole("button", { name: /Project manager/ }).count(),
  ).toBe(1);

  const composer = chat.getByRole("textbox", { name: "Message Issues…" });
  await composer.fill("Add a log.");
  await composer.press("Enter");
  const log = chat.getByRole("log");
  await log.getByText("Add a log.", { exact: true }).waitFor();
  await log.getByText("Done.", { exact: true }).waitFor();

  await direct.getByRole("button", { name: /Issue router/ }).click();
  const routerComposer = chat.getByRole("textbox", {
    name: "Message the bot…",
  });
  await routerComposer.fill("Which stage failed?");
  await routerComposer.press("Enter");
  await log.getByText("Which stage failed?", { exact: true }).waitFor();
  await log.getByText("Routed.", { exact: true }).waitFor();
});
