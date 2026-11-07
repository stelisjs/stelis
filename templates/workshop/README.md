# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
WORKSHOP_TARGET=~/code/my-app pnpm stelis start
```

Open http://localhost:4236. `WORKSHOP_TARGET` names the repository the workshop manages. It must be a git repository; its checked-out branch is the trunk tasks branch off, shown in the header. The workshop serves on 4234 and 4236 and keeps its event log in its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. `WORKSHOP_DATABASE_URL` points it at another Postgres.

The prompt input of a new task picks the model, effort and permission mode `claude` starts with. Each of them falls back to `claude`'s own default when left unpicked, and a new task starts from the last task's choice. Reopening a task starts `claude` with the task's choice again, and committing it does too, with Sonnet as the model.

## Turns

Implementing runs `claude` as a workflow step in the task's worktree. `claude` is interactive and would never end on its own, so the workshop starts it with a Stop hook that posts the `EndTurn` command when the turn ends. The handler records `TurnEnded` for that session, and the task projection folds it.

The implementing `claude` stays open after its turn: the task becomes implemented and the view moves on to Preview, while the Implement step keeps the live terminal, so you can read what happened or ask for more. It is stopped once the task is merged, or when the task is deleted. Closing `claude` yourself records its exit code and offers to reopen it, resuming the same session. The `ReopenWithPrompt` command takes a task id, a stage (`implementer`) and a prompt, and resumes that stage's session with the prompt; a `claude` still running in it is stopped first.

## Commits

Every turn of the implementing `claude` that leaves the worktree dirty is committed as `wip` when it ends, with `--no-verify`, so hooks do not run on work in progress. The WIP commits step under Implement lists them.

The Commit step, after Review, makes the commit that lands. It soft-resets the branch to where it started, which undoes the `wip` commits and leaves all of their changes staged, then starts a Sonnet `claude` in the worktree with a prompt to commit them. That commit runs the repository's hooks. When the `claude`'s turn ends with a clean worktree, the task records the commit and that `claude` is stopped.

When `git commit` fails, a pre-commit hook rejecting the changes for instance, the committing `claude` ends its turn with what `git commit` printed, which the Stop hook posts as `last_assistant_message`. The workshop stops it and sends `ReopenWithPrompt` to the implementer with that output. The task goes back to implementing; when that turn ends, its work is committed as `wip` and the Commit step starts again.

The Merge step merges the committed branch into the trunk, or into the parent's branch for a subtask. It needs a clean worktree, at least one commit on the branch and no `wip` commits left on it; when the merge fails, the step shows why.

The projection folds stelis's own `RunSucceeded` and `RunFailed` events to record how each process ended, so the workflows start the process and nothing more.

## Subtasks

Hovering a task or a commit on the home page shows a + that starts a subtask. A subtask of a commit branches off that commit and merges into the trunk. A subtask of a task branches off the task's branch and merges into it, so the parent lands all of it at once; once the parent is merged, its remaining subtasks merge into the trunk. A task is deleted only after its subtasks are.

## Previews and reviews

The Preview and Review steps work on the task's worktree, so they are open from the moment the task is implemented until it is deleted: while Claude is still working, after the branch is merged, and while a commit runs. Each says so when the worktree's directory is gone. Review opens the worktree in VS Code.

The preview step runs the target from the task's worktree through `scripts/preview.ts`. The script stops the preview that is still running, if any, empties the `preview` database on the workshop's Postgres, then runs `WORKSHOP_PREVIEW` in the worktree's root with `DATABASE_URL` pointing at that database. The command is `pnpm install && pnpm start` unless set. It is the same command you would use to start the target by hand, with whatever its config reads from the environment to keep it off the trunk's ports; cd into the app first if it lives in a subdirectory. The terminal in the Preview step shows what the target prints, and Restart runs the command again in place of the preview that is still running.

The workshop itself reads `WORKSHOP_PORT`, `WORKSHOP_UI_PORT` and `WORKSHOP_DATABASE_URL`, so a worktree of this repository previews with

```sh
WORKSHOP_PREVIEW='pnpm install && pnpm build && cd templates/workshop && WORKSHOP_PORT=4334 WORKSHOP_UI_PORT=4336 WORKSHOP_DATABASE_URL=$DATABASE_URL WORKSHOP_TARGET=. node ../../stelis/dist/cli/index.js start'
```

## Rebasing

The Rebase step runs `scripts/rebase.ts` in the task's worktree. The script fetches every remote, then rebases the branch onto the branch it merges into: the trunk, or the parent's branch for a subtask. When that branch has an upstream that is ahead of it, the rebase goes onto the upstream instead, so the task lands on what was fetched.

A rebase that stops on conflicts moves the task to Resolve conflict, a step under Rebase that shows up only then. It starts `claude` in the worktree with a prompt to resolve the conflicts and continue the rebase. When its turn ends with no rebase in progress, the task is rebased and `claude` is stopped; while a rebase is still in progress, `claude` stays open for more. Abort rebase runs `git rebase --abort` and leaves the branch as it was.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives a task through the flat test harness against a throwaway git repository that `vitest.config.ts` creates. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real.
