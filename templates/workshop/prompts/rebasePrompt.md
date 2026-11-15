Rebasing this worktree's branch onto {{mainBranch}} before merging it failed with the output below. The branch implements issue {{issueNum}}, which the GetIssue tool returns.
Rebase the branch onto {{mainBranch}}. Resolve every conflict so that both the issue and the changes on {{mainBranch}} keep working, stage the files and run `git -c core.editor=true rebase --continue`. Repeat for every commit that conflicts until the rebase finishes. Do not abort the rebase and do not merge.
If the output is not about conflicts with {{mainBranch}}, change nothing and end your turn with what went wrong.
Do not run the linter or the tests: the workshop runs them as separate steps.

```
{{output}}
```
