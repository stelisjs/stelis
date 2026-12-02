import { defineHandler } from "stelisjs";
import { ReadJobFile } from "../commands/commands.ts";
import { readInside } from "../utils/files.ts";
import { jobPathOf, readJob } from "../utils/jobs.ts";

export default defineHandler({
  trigger: ReadJobFile,
  handler: async ({ payload: { jobNum, path } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    const file = job && (await readInside(jobPathOf(job), path));
    if (file === undefined) {
      throw new Error(`${path} is not a file of job #${jobNum}.`);
    }
    return file;
  },
});
