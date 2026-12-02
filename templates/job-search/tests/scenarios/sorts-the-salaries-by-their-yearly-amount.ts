import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description:
    "sorts the salaries by their yearly amount, with an ad without a salary last",
  given: [
    ad(1, { salary: { max: 60000, currency: "EUR", period: "year" } }),
    ad(2, { salary: { min: 6000, currency: "EUR", period: "month" } }),
    ad(3),
  ],
  when: [],
} satisfies Scenario;

const jobNums = (rows: { jobNum: number }[]) =>
  rows.map(({ jobNum }) => jobNum);

export async function expectAnswers() {
  const descending = await dispatch(ListJobAds, {
    ...initialView,
    sort: { column: "salary", desc: true },
  });
  expect(jobNums(descending.rows)).toEqual([2, 1, 3]);
  const ascending = await dispatch(ListJobAds, {
    ...initialView,
    sort: { column: "salary", desc: false },
  });
  expect(jobNums(ascending.rows)).toEqual([1, 2, 3]);
}
