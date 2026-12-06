import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dispatch, state, type Scenario } from "stelisjs/testing";
import { beforeEach, expect } from "vitest";
import { UploadCv } from "../../commands/commands.ts";
import { jobSearch } from "../../job-search.config.ts";
import { jobSearchProjection } from "../../projections/jobSearch.ts";
import { attachCv, CV_ATTACHMENT } from "../files.ts";
import { askedFor, assistant, cvRun, eventually } from "../sessions.ts";

const PDF = "%PDF-1.7 Ana Horvat";

const upload = { attachmentId: CV_ATTACHMENT, filename: "Ana Horvat.pdf" };

beforeEach(() => attachCv(PDF));

export const steps = assistant((session) =>
  session.finish("Saved Senior TypeScript, remote EU."),
);

export default {
  description:
    "commits the uploaded CV in the target in place of the one there, and has the assistant turn it into searches; the same CV again starts another reading and no commit",
  when: [UploadCv.create(upload)],
} satisfies Scenario;

const git = (...args: string[]) =>
  execFileSync("git", ["-C", jobSearch.target, ...args], {
    encoding: "utf8",
  }).trim();

export async function expectAnswers() {
  expect(git("ls-tree", "--name-only", "HEAD")).toBe("about.md\ncv.pdf");
  expect(git("log", "-1", "--format=%s")).toBe("cv: Ana Horvat.pdf");
  expect(git("status", "--porcelain")).toBe("");
  expect(readFileSync(join(jobSearch.target, "cv.pdf"), "utf8")).toBe(PDF);
  await eventually(() => expect(cvRun()?.status).toBe("succeeded"));
  expect(state(jobSearchProjection).cv).toEqual({
    path: "cv.pdf",
    filename: "Ana Horvat.pdf",
  });
  expect(askedFor("plan-searches")).toMatchObject([
    {
      cwd: jobSearch.target,
      prompt: expect.stringContaining(
        "Turn the CV into searches with the `job-search:plan-searches` skill.",
      ),
    },
  ]);

  const commits = git("rev-list", "--count", "HEAD");
  await dispatch(UploadCv, upload);

  await eventually(() => expect(askedFor("plan-searches")).toHaveLength(2));
  expect(git("rev-list", "--count", "HEAD")).toBe(commits);
}
