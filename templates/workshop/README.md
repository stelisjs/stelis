# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start. Every value in it is a literal, and the handlers, workflows and `config.ts` import it. `target` names the repository the workshop manages, as a path relative to the file or absolute; it must be inside a git repository, and `stelis start` fails at once when it is not. `mainBranch` is the trunk issues branch off, shown at the foot of the sidebar, and `worktreeRoot` the directory the issues' worktrees go in, `<target>.worktrees` beside the target. The workshop serves on `port` and `uiPort`, 4234 and 4236, and keeps its event log in `db`, its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. A second clone for another project picks ports, preview ports and a Postgres port that nothing else on the machine uses, and changes the port in `docker-compose.yml` with `db`.

A new issue has an optional title and a description, and is implemented once it has at least one of them. The title is shown above the description and is edited with the pencil that appears when hovering it. `claude` starts with the title as a heading followed by the description, and the title names the issue's branch, which is just `issue/<number>` for an untitled issue.

The prompt input of a new issue picks the model, effort and permission mode `claude` starts with. Each of them falls back to `claude`'s own default when left unpicked, and a new issue starts from the last issue's choice. Every session on the issue starts `claude` with the issue's choice unless given its own, and the commit stage does too, with Sonnet as the model.

Issues are numbered from 1 in the order they are created, and a number is never given out twice, deleted issues included. Implementing an issue cuts the branch `issue/<number>-<title>` from the trunk, and a worktree of the same name under `<target>.worktrees` beside the target.

An open issue is at `/issue/<number>`, which shows the step its status points to. A step you pick is at `/issue/<number>/<step>`, `/issue/3/preview` for instance, and a stage at `/issue/<number>/session/<session>/<stage>`, `/issue/3/session/1/lint`. A picked step stays until the issue's status changes; the URL then goes back to `/issue/<number>`.

## Sessions

Everything that runs on an issue runs in a session. Implementing an issue cuts its branch and starts an implement session, and the + beside Sessions on the issue page starts another: Implement issue starts `claude` with the issue text again, Empty session starts `claude` with no prompt for you to drive from the terminal. A session is created by the `StartSession` command, which takes the issue, a kind (`implement`, `empty`, `rebase`), an optional prompt and optional `claude` options; the Rebase button on the Merge step sends it with `rebase`. Sessions are named after their kind, and a repeated kind is numbered: Implement, Implement (2), Rebase, Implement (3). One session runs at a time per issue: while a stage runs, no other session starts and the issue does not merge.

A session has five stages, each run in the issue's worktree. Setup starts with the session and hands over to the agent, and nothing after the agent runs until you start it:

1. **Setup** runs the config's `setup` command in the worktree, so a fresh worktree has its dependencies and build before `claude` sees it. This repository's setup is `pnpm install && pnpm build`, since the template imports `stelisjs` from the worktree's own build. It is skipped in a rebase session and when the config sets no `setup`. Once it is done or skipped the agent starts; a failed setup stops the session with its output and offers Run again and Next.
2. **Agent** starts `claude`, told not to lint, test or commit. `claude` is interactive and would never end on its own, so the workshop starts it with a Stop hook that posts the `EndTurn` command when the turn ends, and the handler records `TurnEnded` for that `claude` session; the stage ends there.
3. **Lint** runs the config's `lint` command, or `pnpm lint` when the worktree's `package.json` has a `lint` script, and is skipped when neither is set.
4. **Test** does the same with `test` and the `test` script.
5. **Commit** stages every change and starts a Sonnet `claude` with a prompt to commit them, running the repository's hooks. It ends when that `claude`'s turn ends with a clean worktree, and is skipped when the worktree is already clean.

The stages are meant to run in order: a stage that ended shows **Next**, which starts the stage after it with the `RunStage` command. Any lint, test or commit stage can also be picked in the session and started from its page with Run, so commit can follow the agent straight away, and Run again repeats a stage that already ran. Starting a stage puts every stage after it back to not started; the stages it jumps over stay not started. `RunStage` takes the issue, the session and the stage, and refuses only while a stage runs on the issue. A session whose stage ended and whose next stage has not started is waiting: the graph shows it like an issue not started, and it blocks neither another session nor a merge. A setup that did not fail is never waiting: the session runs on into the agent. Once its commit stage is done or skipped the session is done, and the issue page goes to Preview.

The agent's `claude` stays open after its turn, so you can read what happened or ask for more; it is stopped once the issue is merged or deleted. Closing it yourself records its exit code and offers to resume it, in the same `claude` session.

A failed lint, test or commit stage offers **Send to Claude**, Run again and Next. Send to Claude resumes the agent's `claude` session with the output and a prompt to fix it; when its turn ends you look at what it did and start lint again. The stage's last failure stays on its page meanwhile. Run again runs the failed stage once more, and Next goes on past it. The prompt holds the last 20,000 characters of the output. Lint and test keep their full output in a log file under the system's temporary directory, which the prompt names and the agent's `claude` is started with `--add-dir` to read. When `git commit` fails, a pre-commit hook rejecting the changes for instance, the committing `claude` ends its turn with what `git commit` printed, which is what the agent gets.

The `ResumeSession` command takes the issue, the session and an optional prompt, and resumes that session's agent the same way; a `claude` still open in it is stopped first. Its optional `fixing` names a failed stage, and without a prompt the handler builds the failure prompt from that stage's output and log, which is what Send to Claude sends.

The issue page lists the sessions, newest first, beside the Issue, Preview, Review and Merge steps. A running or waiting session, or the one you have open, shows its stages, and the others are collapsed until you expand them. A stage shows its terminal and how it ended, and the issue opens on the latest session's last stage that ran, where its buttons are, or on Preview once that session is done.

## Merging

The Merge step runs `scripts/merge.ts` in the trunk's checkout. The script runs `git merge --no-edit` with the issue's branch, and the step shows its output in a terminal. It needs a clean worktree, at least one commit on the branch, the trunk checked out and no stage running. A merge that fails is aborted, so the checkout is left as it was, and the terminal shows why it failed. Merges run one at a time.

Every minute the workshop reads the trunk's head and records `TrunkMoved` when it changed, as a merge does right away. On that, and whenever a commit stage ends, it checks each open issue with commits on its branch against the trunk with `git merge-tree`, and records `MergeChecked`; the Merge step shows the result. When the branch no longer merges, the Merge step offers **Rebase** beside Merge, which starts a rebase session.

A rebase session's agent stage runs `scripts/rebase.ts` in the worktree. The script fetches every remote, then rebases the branch onto the trunk, or onto the trunk's upstream when it is ahead, so the issue lands on what was fetched. A rebase that stops on conflicts starts `claude` in the worktree with a prompt to resolve the conflicts and continue the rebase; the stage ends when its turn ends with no rebase in progress, and Abort rebase runs `git rebase --abort` and fails the stage instead. Next on the rebased agent stage then starts lint on the rebased branch, as in any session.

The projection folds stelis's own `RunSucceeded` and `RunFailed` events to record how each process ended, so the workflows start the process and nothing more.

## Previews and reviews

The Preview, Review and Merge steps work on the issue's worktree, so they are open from the moment the issue is implemented until it is deleted: while Claude is still working, after the branch is merged, and while a session runs. Each says so when the worktree's directory is gone. Review opens the worktree in VS Code.

The preview step runs the target from the issue's worktree through `scripts/preview.ts`. The script stops the preview that is still running, if any, empties the `previewDatabase` on the workshop's Postgres, then runs the config's `preview` command in the worktree's root with `DATABASE_URL` pointing at that database. It is the same command you would use to start the target by hand, with whatever its config reads from the environment to keep it off the trunk's ports; cd into the app first if it lives in a subdirectory. The terminal in the Preview step shows what the target prints, and Restart runs the command again in place of the preview that is still running.

This repository's `project.config.ts` previews the workshop itself: its `preview` command builds stelis and starts the workshop from the worktree. The `project.config.ts` inside that worktree is the one that runs, and it knows it is a preview because it sits in a linked git worktree, so it serves on 4334 and 4336 and keeps its event log in the preview database, which starts empty on every preview. Its relative `target` resolves inside the worktree, so the previewed workshop manages the worktree's own branch.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives an issue through the flat test harness against a throwaway git repository that `tests/setup.ts` creates and substitutes into a mock of `project.config.ts`. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real, and so do the setup, lint and test commands a test sets on the mocked config.
