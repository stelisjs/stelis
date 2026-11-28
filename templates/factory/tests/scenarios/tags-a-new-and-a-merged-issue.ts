import { expect } from "vitest";
import { dispatch, type Scenario } from "stelisjs/testing";
import {
  GetIssue,
  ListIssues,
  ListTags,
  TagIssue,
} from "../../commands/commands.ts";
import { IssueMerged } from "../../events/events.ts";
import { issues } from "../../projections/issues.ts";
import { started, written } from "../given.ts";

export default {
  description: "tags an issue that has not started and one that has merged",
  given: [
    ...written(1),
    ...started(2),
    IssueMerged.create({ issueNum: 2, base: "base", sha: "sha" }),
  ],
  when: [
    TagIssue.create({ issueNum: 1, tags: ["chat", " Server Error "] }),
    TagIssue.create({ issueNum: 2, tags: ["github", "chat", "github"] }),
  ],
  expectProjection: [
    issues,
    {
      issues: {
        1: { status: "new", tags: ["chat", "server error"] },
        2: { status: "merged", tags: ["github", "chat"] },
      },
    },
  ],
} satisfies Scenario;

export async function expectAnswers() {
  expect((await dispatch(GetIssue, { issueNum: 2 })).tags).toEqual([
    "github",
    "chat",
  ]);
  expect((await dispatch(ListIssues, {})).issues).toMatchObject([
    { issueNum: 1, tags: ["chat", "server error"] },
    { issueNum: 2, tags: ["github", "chat"] },
  ]);
  expect(await dispatch(ListTags, {})).toEqual({
    tags: ["chat", "github", "server error"],
  });
}
