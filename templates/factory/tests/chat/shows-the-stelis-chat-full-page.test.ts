import { expect, test } from "vitest";
import { bots, page } from "stelisjs/testing";
import { projectManager } from "../../bots/projectManager.ts";

test("The chat UI shows the Stelis chat filling the page with no launcher, dialog or factory, and the bot answers a message sent from it", async () => {
  bots({ [projectManager.id]: (session) => session.say("Done.") });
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

  const composer = chat.getByRole("textbox", { name: "Message the bot…" });
  await composer.fill("Add a log.");
  await composer.press("Enter");
  const log = chat.getByRole("log");
  await log.getByText("Add a log.", { exact: true }).waitFor();
  await log.getByText("Done.", { exact: true }).waitFor();
});
