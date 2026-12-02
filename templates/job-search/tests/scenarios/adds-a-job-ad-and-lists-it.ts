import { dispatch, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobAd, ListJobAds } from "../../commands/commands.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { initialView } from "../../ui/job-search/state.ts";

const SUMMARY =
  "Backend work on the checkout team of a cross-border ecommerce platform. Asks for 5+ years of TypeScript and Node.js.";

export default {
  description: "adds a job ad with the next number and lists it",
  when: [
    AddJobAd.create({
      url: "https://jobs.example.com/1",
      title: "Senior Software Engineer",
      company: "Motion Recruitment",
      recruiter: "Motion Recruitment",
      location: "Washington, DC",
      country: "US",
      remote: "remote",
      eligibility: "US work authorization, EST hours",
      seniority: "senior",
      employment: "full-time",
      experience: 5,
      stack: ["TypeScript", "Node.js", "NestJS"],
      salary: { min: 170000, max: 200000, currency: "USD", period: "year" },
      source: "Motion Recruitment",
      postedAt: "2026-11-20",
      applyBy: "2026-12-20",
      summary: SUMMARY,
      description: "Build the checkout.",
    }),
  ],
  expectProjection: [jobSearchProjection, { changes: 1, unchecked: 1 }],
} satisfies Scenario;

export async function expectAnswers() {
  expect(
    await dispatch(AddJobAd, {
      url: "https://jobs.example.com/2",
      title: "Staff engineer",
      company: "Globex",
      remote: "remote",
      seniority: "staff",
      employment: "contract",
      stack: [],
      source: "Globex",
      summary: "Leads the platform.",
      description: "Lead the platform.",
    }),
  ).toEqual({ jobNum: 2 });
  const { rows, total } = await dispatch(ListJobAds, initialView);
  expect(total).toBe(2);
  expect(rows).toEqual([
    expect.objectContaining({ jobNum: 2, title: "Staff engineer" }),
    {
      jobNum: 1,
      url: "https://jobs.example.com/1",
      title: "Senior Software Engineer",
      company: "Motion Recruitment",
      recruiter: "Motion Recruitment",
      location: "Washington, DC",
      country: "US",
      remote: "remote",
      eligibility: "US work authorization, EST hours",
      seniority: "senior",
      employment: "full-time",
      experience: 5,
      stack: ["TypeScript", "Node.js", "NestJS"],
      salary: { min: 170000, max: 200000, currency: "USD", period: "year" },
      source: "Motion Recruitment",
      postedAt: "2026-11-20",
      applyBy: "2026-12-20",
      summary: SUMMARY,
      foundAt: expect.any(String),
      status: "new",
    },
  ]);
}
