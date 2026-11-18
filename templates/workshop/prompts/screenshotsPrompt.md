Record screenshots of the scenarios that show what issue {{issueNum}} changes. Do not change any files and do not commit.

1. Read the issue with the GetIssue tool. Then read what this worktree changes since it branched off {{mainBranch}}: `git diff $(git merge-base HEAD {{mainBranch}})` for the tracked files and `git status --short` for the new ones.
2. Read the scenario files, `tests/scenarios/**/*.ts` in each package under `templates/`, and pick the ones whose commands show the changed behaviour in a page. Pick none when the change shows in no page.
3. Run `pnpm build` in the root of the worktree. Then, in each package you picked scenarios from, run `pnpm record` followed by their paths, such as `pnpm record tests/scenarios/creates-an-issue.ts`. It saves a screenshot of the page after each command of a scenario.

End your turn with the scenarios you recorded and any that failed, or with why no scenario shows the change.
