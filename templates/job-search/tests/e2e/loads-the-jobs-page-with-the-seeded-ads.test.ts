import { expect, test } from "vitest";
import { page, play } from "stelisjs/testing";
import { OpenJobs } from "../../commands/commands.ts";
import { ad } from "../given.ts";

const titles = ["Platform engineer", "Staff engineer", "Senior engineer"];

test("the Jobs page lists the seeded ads newest first, with their count and no paging", async () => {
  await play({
    description: "seeds three job ads",
    given: [
      ad(1, { title: "Senior engineer" }),
      ad(2, { title: "Staff engineer", company: "Globex" }),
      ad(3, { title: "Platform engineer", company: "Initech" }),
    ],
    when: [OpenJobs.create({})],
  });

  const cards = page().locator("article");
  await cards.nth(2).waitFor();
  const shown = await cards.evaluateAll((each) =>
    each.map((card) => card.querySelector("h3")?.textContent),
  );
  expect(shown).toEqual(titles);
  await page().getByText("3 job ads").waitFor();
  expect(await page().getByLabel("Pages").count()).toBe(0);
});
