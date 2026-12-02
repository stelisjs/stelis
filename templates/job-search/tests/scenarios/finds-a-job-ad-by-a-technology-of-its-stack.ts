import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds, SearchJobAds } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description: "finds a job ad by a technology of its stack",
  given: [
    ad(1, { stack: ["TypeScript", "Node.js"] }),
    ad(2, { stack: ["Python", "Django"] }),
  ],
  when: [],
} satisfies Scenario;

export async function expectAnswers() {
  const { ads } = await dispatch(SearchJobAds, { text: "django" });
  expect(ads.map(({ jobNum }) => jobNum)).toEqual([2]);
  const listed = await dispatch(ListJobAds, { ...initialView, text: "node" });
  expect(listed.rows.map(({ jobNum }) => jobNum)).toEqual([1]);
}
