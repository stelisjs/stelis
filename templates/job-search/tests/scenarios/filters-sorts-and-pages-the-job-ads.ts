import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds, SetJobAdStatus } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description:
    "filters by status, remote, country, seniority and experience, sorts by company and pages the job ads",
  given: [
    ad(1, { company: "Delta", remote: "remote", experience: 3 }),
    ad(2, { company: "Alpha", remote: "remote", country: "DE", experience: 5 }),
    ad(3, { company: "Charlie", remote: "onsite", experience: 8 }),
    ad(4, { company: "Bravo", remote: "remote", country: "US" }),
    ad(5, { company: "Echo", remote: "hybrid", seniority: "mid" }),
  ],
  when: [SetJobAdStatus.create({ jobNum: 4, status: "dismissed" })],
} satisfies Scenario;

const companies = (rows: { company: string }[]) =>
  rows.map(({ company }) => company);

export async function expectAnswers() {
  const sorted = { column: "company", desc: false } as const;
  const first = await dispatch(ListJobAds, {
    ...initialView,
    remote: ["remote", "hybrid"],
    status: ["new"],
    sort: sorted,
    pageSize: 2,
  });
  expect(first.total).toBe(3);
  expect(companies(first.rows)).toEqual(["Alpha", "Delta"]);

  const second = await dispatch(ListJobAds, {
    ...initialView,
    remote: ["remote", "hybrid"],
    status: ["new"],
    sort: sorted,
    pageSize: 2,
    page: 1,
  });
  expect(companies(second.rows)).toEqual(["Echo"]);

  const senior = await dispatch(ListJobAds, {
    ...initialView,
    country: ["HR", "DE"],
    seniority: ["senior"],
    sort: sorted,
  });
  expect(companies(senior.rows)).toEqual(["Alpha", "Charlie", "Delta"]);

  const experienced = await dispatch(ListJobAds, {
    ...initialView,
    experience: [3, 5],
    sort: { column: "experience", desc: true },
  });
  expect(companies(experienced.rows)).toEqual(["Alpha", "Delta"]);

  const descending = await dispatch(ListJobAds, {
    ...initialView,
    sort: { column: "company", desc: true },
  });
  expect(companies(descending.rows)).toEqual([
    "Echo",
    "Delta",
    "Charlie",
    "Bravo",
    "Alpha",
  ]);
}
