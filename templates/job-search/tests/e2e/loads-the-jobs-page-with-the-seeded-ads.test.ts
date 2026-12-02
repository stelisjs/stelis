import { expect, test } from "vitest";
import { page, play } from "stelisjs/testing";
import { OpenJobs } from "../../commands/commands.ts";
import { ad } from "../given.ts";

const titles = ["Platform engineer", "Staff engineer", "Senior engineer"];

test("the Jobs page lists the seeded ads newest first, with their count and one page", async () => {
  await play({
    description: "seeds three job ads",
    given: [
      ad(1, { title: "Senior engineer" }),
      ad(2, { title: "Staff engineer", company: "Globex" }),
      ad(3, { title: "Platform engineer", company: "Initech" }),
    ],
    when: [OpenJobs.create({})],
  });

  const rows = page().locator(
    'tbody tr:not(:has([aria-label^="Summary of job"]))',
  );
  await rows.nth(2).waitFor();
  const shown = await rows.evaluateAll((each) =>
    each.map((row) => row.querySelector("td")?.textContent),
  );
  expect(shown).toEqual(titles);
  await page().getByText("3 job ads").waitFor();
  expect(await page().getByLabel("Page", { exact: true }).textContent()).toBe(
    "Page 1 of 1",
  );
});
