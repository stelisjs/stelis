# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start. Every value in it is a literal, and the command handlers and `config.ts` import it. `target` names the repository the workshop manages, as a path relative to the file or absolute; it must be inside a git repository, and `stelis start` fails at once when it is not. `mainBranch` is the trunk issues branch off, shown at the foot of the sidebar, and `worktreeRoot` the directory the issues' worktrees go in, `<target>.worktrees` beside the target. The workshop serves on `port` and `uiPort`, 4234 and 4236, and keeps its event log in `db`, its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. A second clone for another project picks ports, preview ports and a Postgres port that nothing else on the machine uses, and changes the port in `docker-compose.yml` with `db`.

A new issue is written in a markdown editor (Milkdown's Crepe) that fills the page, and Rendered and Markdown at its bottom left switch between the formatted text and the raw markdown. It starts as a `# New Issue` heading with the cursor on an empty line below it. The issue can be started once its text has a title or a description. A first line that is a `# ` heading is the issue's title and the rest is its description; without one the issue is untitled. `claude` starts with the title as a heading followed by the description, and the title names the issue's branch, which is just `issue/<number>` for an untitled issue.

The model, effort and permission mode choices beside the Start button at the bottom right of the editor pick the model, effort and permission mode `claude` starts with. Each of them falls back to `claude`'s own default when left unpicked, and a new issue starts from the last issue's choice. Every session on the issue starts `claude` with the issue's choice unless given its own, and the commit step does too, with Sonnet as the model.

Issues are numbered from 1 in the order they are created, and a number is never given out twice, deleted issues included. Starting an issue cuts the branch `issue/<number>-<title>` from the trunk, and a worktree of the same name under `<target>.worktrees` beside the target.

An open issue is at `/issue/<number>`, which shows the step its status points to. A step you pick is at `/issue/<number>/<step>`, `/issue/3/lint` for instance, and a session at `/issue/<number>/session/<stepId>`, with the session's step id. A picked step stays until the issue's status changes; the URL then goes back to `/issue/<number>`.

## The issue page

The issue page lists the issue's steps in the order the work goes through them, numbered from the list as it stands:

1. **Setup**
2. **Sessions**, with a + to start another, and every session listed under it
3. **Format**
4. **Lint**
5. **Tests**
6. **Review**, with the lines added and removed beside it
7. **Commit**
8. **Rebase**, listed only while the branch conflicts with the trunk
9. **Merge**

The numbers follow the list, so Merge is 8 when Rebase is not listed. Setup, every session, format, lint, tests and commit are issue steps: each runs in the issue's worktree with its own run and terminal, shows how it ended, and shows its status beside its name. A step is the command that starts it: `SetupWorktree`, `RunProjectCommand`, `ImplementIssue`, `StartSession`, `CommitIssue` or `RebaseIssue`, and the command's id is the step's `stepId`. Its command handler tags every run with that `stepId` and returns whether the step is done, failed or skipped, the `StepResult` each of these commands declares as its result, which the log records on `stelis.CommandHandled`; a step whose handler throws once it has started is failed with the reason from `stelis.CommandFailed`. A command rejected before its handler appends anything adds no step. `ResumeSession`, `ContinueRebase` and `AbortRebase` name the step they act on, and their ends end it the same way. A handler that returns nothing leaves its step running, as a rebase stopped on conflicts does. Running a step again starts a new step with a new `stepId`, and its page shows the latest one. Review and Merge are pages of the list that record no issue step. A step can start whenever you want, even while others run on the issue. Each button sends one command, and its handler does that job and nothing after it. Some steps start the next one by themselves: setup starts the first session, an implement session starts format, format starts lint, lint starts tests, a failed lint goes back to `claude`, and a failed rebase starts an empty session. A skipped step counts as done there. Every other end waits for you to press the next button. A command sent while the same command still runs on the issue, its handler's `concurrency.key` being the issue number, waits for it to end and then runs against what it left, so a second Start fails because the issue is already started. A job that fails shows its reason on the page.

The issue opens on the step its status points to: the step that is running, failed or ended last, Review once the tests are through, and Merge, or Rebase while it is listed, once the work is committed.

## Setup

**Start** on the issue form sends `SetupWorktree` with the issue's title, description and `claude` options. It cuts the branch and the worktree, records the options on the issue, and runs setup: the config's `setup` command in the worktree, so a fresh worktree has its dependencies and build before `claude` sees it. This repository's setup is `pnpm install && pnpm build`, since the template imports `stelisjs` from the worktree's own build. It is skipped when the config sets no `setup`. Once setup is done or skipped, the first session starts by itself with `ImplementIssue`. A failed setup starts nothing: it shows its output, **Next: Implement**, which starts the first session on that worktree anyway, and Run again, which sends `RunProjectCommand` with `setup` to run it again in the same worktree. Running setup again later starts no session.

## Sessions

A session is a step with one `claude` working in the issue's worktree: `implement`, `empty` or `rebase`. The first starts after setup, and the + beside Sessions starts another: Implement issue sends `ImplementIssue`, which starts `claude` with the issue text, and Empty session sends `StartSession`, which starts `claude` with no prompt for you to drive from the terminal. `ImplementIssue` takes the issue and optional `claude` options, falling back to the ones Start recorded; `StartSession` takes the issue, an optional prompt and optional `claude` options. The Rebase step sends `RebaseIssue`, which starts a rebase session. Each of them needs the issue's worktree and fails with "The worktree … is gone." when it was removed. Sessions are named after their step, and a repeated one is numbered: Implement, Implement (2), Rebase, Implement (3).

`claude` is told not to lint, test or commit. It is interactive and would never end on its own, so the workshop starts it with a Stop hook that posts the `EndTurn` command to `/api/runs/:runId/commands/EndTurn` when the turn ends, with the run that started that `claude` in the path, and the handler records `TurnEnded`. When a run's turn ends, the workshop stops that `claude` and ends the session. Starting or resuming a session puts format, lint, tests and commit back to not started. An implement session that ends done starts format by itself; an empty or rebase session, or one that failed, shows **Next: Format** once it ends.

The session's terminal keeps what `claude` printed, and **Resume Claude** reopens the same `claude` session to ask for more. Closing `claude` yourself mid-turn ends the session too, failed unless `claude` exited cleanly, and offers the same resume. Deleting the issue first sends `StopRuns` with every run still open on it, then `DeleteIssue`. The `ResumeSession` command takes the issue, the session's `stepId` and `sessionId`, its optional `claude` options and an optional prompt, and resumes that `claude` session the same way. Its optional `failure` carries a failed step's name and output, and without a prompt the handler builds the failure prompt from them. On a rebase session Resume Claude sends `ContinueRebase` instead, which also takes the commit the rebase started `onto`, resumes the session's `claude` and then finishes the rebase as described under Rebase and merge.

The commands carry everything they act on. The page keeps track of the steps from those commands, their ends and the runs' tags, and sends the session, the failure output or the runs to stop; the handlers only check the issue and its worktree.

## Format, lint, tests and commit

1. **Format** runs the config's `format` command, which rewrites the files in the worktree, and is skipped when it is not set.
2. **Lint** runs the config's `lint` command, and is skipped when it is not set.
3. **Tests** does the same with `test`.
4. **Commit** stages every change and starts a Sonnet `claude` with a prompt to commit them, running the repository's hooks. It ends when that `claude`'s turn ends with a clean worktree, and is skipped when the worktree is already clean.

These steps run in order. A format that is done or skipped starts lint, and a lint that is done or skipped starts tests, so the end of an implement session runs all three until one fails. A failed lint sends its output to `claude` by itself, as Send to Claude does. A failed format or failed tests shows **Next** instead, which starts the step after it. Next on tests goes to Review, whose Next starts commit, and Next on commit goes to Merge, or to Rebase while it is listed. Any of them can also be started from its page with Run, so commit can follow a session straight away, and Run again repeats a step that already ran. Starting a step puts every step after it back to not started; the steps it jumps over stay not started. Next and Run on setup, format, lint and tests send `RunProjectCommand`, which takes the issue and `command`, the name of one of the config's commands: `setup`, `format`, `lint` or `test`. Next and Run on commit send `CommitIssue`, which takes the issue.

A failed format, tests or commit offers **Send to Claude**, Run again and Next, and so does a failed lint on an issue where no session has started `claude`. Send to Claude resumes the `claude` of the session that ran last with the output and a prompt to fix it, and is disabled while that `claude` is still working; when its turn ends an implement session starts format again, and after any other session you start it. The step's last failure stays on its page meanwhile. Run again runs the failed step once more, and Next goes on past it. The step keeps the last 256 KiB of what its command printed. The prompt holds the last 20,000 characters of that and names a file with all of it, which every session's `claude` is started with `--add-dir` to read. When `git commit` fails, a pre-commit hook rejecting the changes for instance, the committing `claude` ends its turn with what `git commit` printed, which is what the session gets.

## Review

Review counts the lines the worktree changed since the branch's base, committed or not and new files included, with the `ReadDiff` query, and opens the worktree in VS Code. It also previews the issue: Preview sends `PreviewIssue`, whose handler records `PreviewStarted` and runs the target from the issue's worktree through `scripts/preview.ts`. The script stops the preview that is still running, if any, empties the `previewDatabase` on the workshop's Postgres, then runs the config's `preview` command in the worktree's root with `DATABASE_URL` pointing at that database. It is the same command you would use to start the target by hand, with whatever its config reads from the environment to keep it off the trunk's ports; cd into the app first if it lives in a subdirectory. The terminal below shows what the target prints, and Restart preview runs the command again in place of the preview that is still running. `PreviewIssue` takes `concurrency: { limit: Infinity }`, so the new preview starts while the old one is still being stopped.

Review, Rebase and Merge work on the issue's worktree, so they are open from the moment the issue is started until it is deleted, and each says so when the worktree's directory is gone.

This repository's `project.config.ts` previews the workshop itself: its `preview` command builds stelis and starts the workshop from the worktree. The `project.config.ts` inside that worktree is the one that runs, and it knows it is a preview because it sits in a linked git worktree, so it serves on 4334 and 4336 and keeps its event log in the preview database, which starts empty on every preview. Its relative `target` resolves inside the worktree, so the previewed workshop manages the worktree's own branch.

## Rebase and merge

Every minute the `watchTrunk` process manager sends `CheckTrunk`, whose handler reads the trunk's head and records `TrunkMoved` when it changed, as a merge does right away. A tick that comes while the last check still runs is ignored. The issue page asks the `ReadMergeCheck` query whenever the issue or the trunk changes, which checks the branch against the trunk with `git merge-tree`. While the branch no longer merges, the issue lists the Rebase step, whose **Rebase** sends `RebaseIssue` to start a rebase session.

A rebase session runs `scripts/rebase.ts` in the worktree. The script fetches every remote, then rebases the branch onto the trunk, or onto the trunk's upstream when it is ahead, so the issue lands on what was fetched. A rebase that stops on conflicts starts `claude` in the worktree with a prompt to resolve the conflicts and continue the rebase. When its turn ends with no rebase in progress the session ends. When the rebase is still in progress the session keeps running without `claude`, so nothing else starts on the half-rebased worktree, and Resume Claude picks up the conflicts again. Abort rebase stops the session's `claude` with `StopRuns`, then sends `AbortRebase`, which runs `git rebase --abort` and fails the session instead. A rebase session that fails on its own starts an empty session for you to sort the branch out from its terminal; an aborted one starts nothing. Once the branch merges again the Rebase step is no longer listed, and format is next, as after any session.

**Merge** sends `MergeIssue`. Its handler checks the issue, records `MergeStarted`, runs `scripts/merge.ts` in the trunk's checkout, and records `IssueMerged` and `TrunkMoved`, or `MergeFailed`. The script runs `git merge --no-edit` with the issue's branch, and the step shows its output in a terminal. The step is disabled until the commit step is done or skipped, and while the issue lists Rebase. The merge needs a clean worktree, at least one commit on the branch, the trunk checked out and nothing running on the issue. A merge that fails is aborted, so the checkout is left as it was, and the terminal shows why it failed. Merges run one at a time.

## Handlers and process managers

Every event the workshop records is appended by a command handler, and every command ends in the log with `stelis.CommandHandled`, `stelis.CommandRejected` or `stelis.CommandFailed`. Each file in `handlers/` default-exports the handler for one command or query and is named after it: `issues/` holds the issue's own commands, preview and merge; `steps/` the issue steps; `queries/` the queries; `runs/` the commands that end and stop runs. `workshop.ts` holds what several handlers share, such as `runAgent`, which starts a `claude` step. A handler runs its processes with `execute`, which tags each run with the command's id and type. The process managers send commands and append nothing themselves. `process-managers/trunk.ts` holds `watchTrunk`, which reacts to a cron tick. `process-managers/steps.ts` holds `startNextStep`, which reacts to the events the step handlers record when a step ends: `WorktreeSetUp` from setup, `IssueImplemented` from an implement session that ends done, started or resumed, `IssueFormatted` from a format that is done or skipped, `LintSucceeded` and `LintFailed` from lint, and `RebaseFailed` from a rebase that fails. It sends `ImplementIssue`, `RunProjectCommand` with `format`, `lint` or `test`, `ResumeSession` with the lint output, or `StartSession`, without waiting for them. `config.ts` lists every handler under `handlers` and both process managers under `processManagers`.

The projection folds stelis's own `RunSucceeded` and `RunFailed` events to record how each process ended, so the handlers start the process and nothing more.

## Chat

The status bar along the bottom shows the stelis version, and the chat button at its right end opens the stelis chat widget. Its look is the `statusBar` of the UI entry in `config.ts`. A bot is created there from the `claude` template in `bots/claude-template.ts`, which picks its model, effort and allowed tools. The bot runs `claude` in the workshop's own directory and reaches the workshop through the MCP server in `.mcp.json`: it can create an issue with `CreateIssue`, give it a title and description with `WriteIssue`, and read the repository and an issue's diff with `ReadRepository` and `ReadDiff`. Implementing the issue stays with you on the issue page. A turn ends through the `stelis end-session` hook in `.claude/bot-hooks.json`, and a message sent within five minutes resumes the same `claude` session.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives an issue through the flat test harness against a throwaway git repository that `tests/setup.ts` creates and substitutes into a mock of `project.config.ts`. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real, and so do the setup, format, lint and test commands a test sets on the mocked config.
