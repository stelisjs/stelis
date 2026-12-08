import { app, type Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { AddJobAd, SetJobAdStatus } from "../../commands/commands.ts";
import { JobAdFields, jobStream } from "../../events/schema.ts";
import { jobProjection } from "../../projections/job.ts";
import { ad, worktreeAdded } from "../given.ts";

const third = JobAdFields.parse({ ...ad(3).payload, title: "Staff engineer" });

export default {
  description:
    "reads a job from the stream of its own events, which the events of no other job reach",
  given: [ad(1), ad(2), worktreeAdded(2)],
  when: [
    SetJobAdStatus.create({ jobNum: 1, status: "shortlisted" }),
    AddJobAd.create(third),
  ],
} satisfies Scenario;

const jobOf = (jobNum: number) =>
  app().getState(jobProjection, { streamId: jobStream(jobNum) });

export async function expectAnswers() {
  expect(
    app()
      .log.filter(({ streamId }) => streamId.startsWith("job-"))
      .map(({ type, streamId, version }) => ({ type, streamId, version })),
  ).toEqual([
    { type: "JobAdFound", streamId: "job-1", version: 1 },
    { type: "JobAdFound", streamId: "job-2", version: 1 },
    { type: "JobWorktreeAdded", streamId: "job-2", version: 2 },
    { type: "JobAdStatusSet", streamId: "job-1", version: 2 },
    { type: "JobAdFound", streamId: "job-3", version: 1 },
  ]);
  expect(await jobOf(1)).toEqual({
    ad: {
      title: "Senior engineer",
      company: "Acme",
      status: "shortlisted",
      checked: false,
      interested: false,
    },
  });
  expect(await jobOf(2)).toMatchObject({
    ad: { status: "new" },
    job: { jobNum: 2, workspace: { directory: "2-acme-senior-engineer" } },
  });
  expect(await jobOf(3)).toMatchObject({ ad: { title: "Staff engineer" } });
  expect(await jobOf(4)).toEqual({});
}
