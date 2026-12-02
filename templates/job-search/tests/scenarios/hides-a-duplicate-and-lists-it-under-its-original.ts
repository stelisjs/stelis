import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import {
  CheckJobAd,
  GetJobAd,
  ListJobAds,
  ListUncheckedJobAds,
} from "../../commands/commands.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description:
    "hides a duplicate from the table unless asked, and lists it under its original",
  given: [ad(1), ad(2, { source: "Indeed", url: "https://indeed.example/2" })],
  when: [
    CheckJobAd.create({ jobNum: 1 }),
    CheckJobAd.create({ jobNum: 2, duplicateOf: 1 }),
  ],
  expectProjection: [jobSearchProjection, { unchecked: 0 }],
} satisfies Scenario;

export async function expectAnswers() {
  const hidden = await dispatch(ListJobAds, initialView);
  expect(hidden.rows.map(({ jobNum }) => jobNum)).toEqual([1]);
  const shown = await dispatch(ListJobAds, {
    ...initialView,
    duplicates: true,
  });
  expect(
    shown.rows.map(({ jobNum, duplicateOf }) => [jobNum, duplicateOf]),
  ).toEqual([
    [2, 1],
    [1, undefined],
  ]);
  const original = await dispatch(GetJobAd, { jobNum: 1 });
  expect(original.duplicates).toEqual([
    {
      jobNum: 2,
      url: "https://indeed.example/2",
      source: "Indeed",
      title: "Senior engineer",
      company: "Acme",
    },
  ]);
  expect((await dispatch(ListUncheckedJobAds, {})).ads).toEqual([]);
}
