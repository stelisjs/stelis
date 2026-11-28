import { expect, test } from "vitest";
import { bots, page } from "stelisjs/testing";
import { stelisBot } from "../../bots/stelis.ts";

const chat = () => page().getByRole("main", { name: "Stelis chat" });

test("The chat UI shows the root chat full page with none of the factory panels, and the bot answers a message sent from it", async () => {
  bots({ [stelisBot.id]: (session) => session.say("Done.") });
  await chat().waitFor();
  expect(
    await page().getByRole("complementary", { name: "Issues" }).count(),
  ).toBe(0);
  expect(
    await page().getByRole("navigation", { name: "Factory" }).count(),
  ).toBe(0);

  const composer = chat().getByRole("textbox", { name: "Message the bot…" });
  await composer.fill("Add a log.");
  await composer.press("Enter");
  const log = chat().getByRole("log");
  await log.getByText("Add a log.", { exact: true }).waitFor();
  await log.getByText("Done.", { exact: true }).waitFor();
});
