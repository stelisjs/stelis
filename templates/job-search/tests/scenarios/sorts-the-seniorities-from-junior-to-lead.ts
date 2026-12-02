import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description:
    "sorts the seniorities from junior to lead, with an unknown one last",
  given: [
    ad(1, { seniority: "lead" }),
    ad(2, { seniority: "unknown" }),
    ad(3, { seniority: "junior" }),
    ad(4, { seniority: "staff" }),
    ad(5, { seniority: "senior" }),
    ad(6, { seniority: "mid" }),
  ],
  when: [],
} satisfies Scenario;

const seniorities = (rows: { seniority: string }[]) =>
  rows.map(({ seniority }) => seniority);

export async function expectAnswers() {
  const ascending = await dispatch(ListJobAds, {
    ...initialView,
    sort: { column: "seniority", desc: false },
  });
  expect(seniorities(ascending.rows)).toEqual([
    "junior",
    "mid",
    "senior",
    "staff",
    "lead",
    "unknown",
  ]);
  const descending = await dispatch(ListJobAds, {
    ...initialView,
    sort: { column: "seniority", desc: true },
  });
  expect(seniorities(descending.rows)).toEqual([
    "lead",
    "staff",
    "senior",
    "mid",
    "junior",
    "unknown",
  ]);
}
