import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { AddJobWorktree } from "../commands/commands.ts";
import { JobWorktreeAdded } from "../events/events.ts";
import { addWorktree } from "../git/git.ts";
import { jobSearch } from "../job-search.config.ts";
import { readAd, readJob } from "./utils.ts";

function directoryOf(
  jobNum: number,
  { company, title }: { company: string; title: string },
): string {
  const slug = `${company} ${title}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${jobNum}-${slug}` : `${jobNum}`;
}

export default defineHandler({
  trigger: AddJobWorktree,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum } }, ctx) => {
    const { title, company } = await readAd(ctx, jobNum);
    if ((await readJob(ctx, jobNum)) !== undefined) {
      return;
    }
    const directory = directoryOf(jobNum, { title, company });
    const branch = `${jobSearch.jobDirectory}/${directory}`;
    const worktree = join(jobSearch.worktreeRoot, directory);
    await addWorktree(jobSearch.target, worktree, branch, jobSearch.mainBranch);
    await ctx.emit(
      JobWorktreeAdded.create({
        jobNum,
        title,
        company,
        workspace: { directory, branch, worktree },
      }),
    );
  },
});
