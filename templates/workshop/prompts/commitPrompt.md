The work in this worktree is staged. It is a branch off {{mainBranch}} that implements issue {{issueNum}}, which the GetIssue tool returns.
Review the staged changes and commit them as one commit with a conventional commit message. Leave the worktree clean.
If `git commit` fails, a hook rejecting the changes for instance, do not fix anything and do not retry: end your turn with what `git commit` printed, word for word.
