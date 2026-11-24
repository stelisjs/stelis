import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fillPrompt } from "stelisjs";
import { factory } from "../factory.config.ts";
import type { Issue } from "../projections/issues.ts";

export function promptOf(
  name: string,
  issue: Issue,
  values: Record<string, string> = {},
): string {
  const file = join(import.meta.dirname, "../prompts", `${name}.md`);
  return fillPrompt(
    readFileSync(file, "utf8").trimEnd(),
    {
      issueNum: String(issue.issueNum),
      title: issue.title,
      issue: issue.prompt,
      plan:
        issue.plan === undefined ? "" : `\n<plan>\n${issue.plan}\n</plan>\n`,
      mainBranch: factory.mainBranch,
      ...values,
    },
    file,
  );
}
