import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds, SearchJobAds } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description: "finds a job ad by a word of its description, or by its URL",
  given: [
    ad(1, { description: "Work on the LaTeX compiler." }),
    ad(2, { description: "Build the collaborative editor." }),
  ],
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  const { ads } = await dispatch(SearchJobAds, { text: "collab" });
  expect(ads.map(({ jobNum }) => jobNum)).toEqual([2]);
  const byUrl = await dispatch(SearchJobAds, {
    url: "https://jobs.example.com/1",
  });
  expect(byUrl.ads).toEqual([
    {
      jobNum: 1,
      title: "Senior engineer",
      company: "Acme",
      location: "Zagreb",
      country: "HR",
      url: "https://jobs.example.com/1",
    },
  ]);
  const listed = await dispatch(ListJobAds, {
    ...initialView,
    text: "latex",
  });
  expect(listed.rows.map(({ jobNum }) => jobNum)).toEqual([1]);
}
