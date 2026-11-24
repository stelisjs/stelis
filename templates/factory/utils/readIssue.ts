import type { HandlerContext } from "stelisjs";
import { issues, type Issue } from "../projections/issues.ts";

export async function readIssue(
  { getState }: Pick<HandlerContext, "getState">,
  issueNum: number,
): Promise<Issue> {
  const state = await getState(issues);
  const issue = state.issues[issueNum];
  if (issue === undefined) {
    throw new Error(`There is no issue #${issueNum}.`);
  }
  return issue;
}
