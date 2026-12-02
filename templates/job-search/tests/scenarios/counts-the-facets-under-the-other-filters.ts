import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { ListJobAds, SetJobAdStatus } from "../../commands/commands.ts";
import { initialView } from "../../ui/job-search/state.ts";
import { ad } from "../given.ts";

export default {
  description:
    "counts each status, remote, country, seniority, experience and source under every filter but its own, and no ad without a country or an experience",
  given: [
    ad(1, { remote: "remote", source: "LinkedIn", experience: 5 }),
    ad(2, { remote: "remote", source: "Indeed", seniority: "staff" }),
    ad(3, { remote: "onsite", source: "LinkedIn", experience: 3 }),
    ad(4, { remote: "hybrid", source: "LinkedIn", country: "DE" }),
    ad(5, {
      remote: "remote",
      source: "LinkedIn",
      country: undefined,
      seniority: "lead",
    }),
  ],
  when: [SetJobAdStatus.create({ jobNum: 2, status: "shortlisted" })],
} satisfies Scenario;

export async function expectAnswers() {
  const { total, facets } = await dispatch(ListJobAds, {
    ...initialView,
    remote: ["remote"],
    source: ["LinkedIn"],
    country: ["HR"],
  });
  expect(total).toBe(1);
  expect(facets).toEqual({
    status: { new: 1 },
    remote: { remote: 1, onsite: 1 },
    country: { HR: 1 },
    seniority: { senior: 1 },
    experience: { 5: 1 },
    source: { LinkedIn: 1, Indeed: 1 },
  });
}
