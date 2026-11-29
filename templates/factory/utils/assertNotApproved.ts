import type { HandlerContext } from "stelisjs";
import { issues } from "../projections/issues.ts";

export async function assertNotApproved(
  { getState }: Pick<HandlerContext, "getState">,
  suggestion: string,
): Promise<void> {
  const state = await getState(issues);
  const issueNum = state.approvedSuggestions[suggestion];
  if (issueNum !== undefined) {
    throw new Error(
      `This suggestion is already approved as issue #${issueNum}.`,
    );
  }
}
