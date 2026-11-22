import { projection, type Envelope } from "stelisjs/events";
import {
  initial,
  IssueEvent,
  reduceIssues,
  type Issue,
  type IssueCard,
  type Issues,
} from "./issueProjection.ts";
import { findIssue, findTurn } from "./issuesSelectors.ts";

export interface IssueList extends Omit<Issues, "issues"> {
  issues: Record<number, IssueCard>;
}

export const initialList = (): IssueList => initial();

const cardOf = (issue: Issue): Issue => ({
  ...issue,
  prompt: "",
  plans: [],
  documents: [],
  slides: [],
  updates: [],
  steps: issue.steps.map(
    ({ prompt: _prompt, output: _output, message: _message, ...step }) => step,
  ),
  turns: issue.turns.map(
    ({ prompt: _prompt, changes: _changes, ...turn }) => turn,
  ),
});

export function reduceIssueList(
  state: IssueList,
  event: IssueEvent,
  envelope: Envelope,
): IssueList {
  const reduced = reduceIssues(state as Issues, event, envelope);
  if (reduced.issues === state.issues) {
    return reduced;
  }
  const changed = Object.values(reduced.issues)
    .filter((issue) => issue !== state.issues[issue.issueNum])
    .map((issue) => [issue.issueNum, cardOf(issue)]);
  return {
    ...reduced,
    issues: { ...reduced.issues, ...Object.fromEntries(changed) },
  };
}

export const issueList = projection(IssueEvent, {
  initial: initialList,
  reduce: reduceIssueList,
  findIssue: (state: IssueList) => findIssue(state),
  findTurn: (state: IssueList) => findTurn(state),
});
