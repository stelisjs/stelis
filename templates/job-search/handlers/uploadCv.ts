import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { defineHandler } from "stelisjs";
import { cvWorkflow } from "../bots/workflows.ts";
import { UploadCv } from "../commands/commands.ts";
import { CvUploaded } from "../events/events.ts";
import { checkedOutBranch, git } from "../git/git.ts";
import { jobSearch } from "../job-search.config.ts";
import { cvRunOf, jobSearchProjection } from "../projections/jobSearch.ts";

const CV_FILES = ["cv.pdf", "cv.typ", "cv.md", "cv.txt"];

export default defineHandler({
  trigger: UploadCv,
  concurrency: { limit: 1 },
  handler: async ({ payload: { attachmentId, filename } }, ctx) => {
    const path = `cv${extname(filename).toLowerCase()}`;
    if (!CV_FILES.includes(path)) {
      throw new Error("Upload the CV as a PDF, Typst, Markdown or text file.");
    }
    const state = await ctx.getState(jobSearchProjection);
    if (cvRunOf(state)?.status === "running") {
      throw new Error("The CV is being read.");
    }
    const { target, mainBranch } = jobSearch;
    if ((await checkedOutBranch(target)) !== mainBranch) {
      throw new Error(`Check out ${mainBranch} in ${target} to upload a CV.`);
    }
    const bytes = await ctx.attachments!.read(attachmentId);
    const others = CV_FILES.filter((file) => file !== path);
    const tracked = (await git(target, ["ls-files", "--", ...others]))
      .split("\n")
      .filter(Boolean);
    if (tracked.length > 0) {
      await git(target, ["rm", "--quiet", "--force", "--", ...tracked]);
    }
    for (const file of others) {
      if (existsSync(join(target, file))) {
        await rm(join(target, file));
      }
    }
    await writeFile(join(target, path), bytes);
    await git(target, ["add", "--", path]);
    const changed = (
      await git(target, ["status", "--porcelain", "--", path, ...tracked])
    ).trim();
    if (changed !== "") {
      await git(target, [
        "commit",
        "--quiet",
        "-m",
        `cv: ${filename}`,
        "--",
        path,
        ...tracked,
      ]);
    }
    await ctx.emit(CvUploaded.create({ path, filename }));
    await cvWorkflow.start({ input: {} });
  },
});
