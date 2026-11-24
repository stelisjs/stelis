This worktree is a branch off {{mainBranch}} that implements issue {{issueNum}}:

<issue>
# {{title}}

{{issue}}
</issue>

Its uncommitted work, if there is any, is staged.

1. Commit the staged changes as one commit with a conventional commit message. Skip this step when nothing is staged.
2. Rebase the branch onto {{mainBranch}}. Resolve every conflict so that both the issue and the changes on {{mainBranch}} keep working, stage the files and run `git -c core.editor=true rebase --continue`. Repeat for every commit that conflicts until the rebase finishes. Do not abort the rebase and do not merge.

Leave the worktree clean. End your turn with the commit message.
