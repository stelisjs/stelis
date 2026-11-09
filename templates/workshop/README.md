# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start. Every value in it is a literal, and the handlers, workflows and `config.ts` import it. `target` names the repository the workshop manages, as a path relative to the file or absolute; it must be inside a git repository, and `stelis start` fails at once when it is not. `mainBranch` is the trunk issues branch off, shown at the foot of the sidebar, and `worktreeRoot` the directory the issues' worktrees go in, `<target>.worktrees` beside the target. The workshop serves on `port` and `uiPort`, 4234 and 4236, and keeps its event log in `db`, its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. A second clone for another project picks ports, preview ports and a Postgres port that nothing else on the machine uses, and changes the port in `docker-compose.yml` with `db`.

A new issue is written in a markdown editor (Milkdown's Crepe) that fills the page, and Rendered and Markdown at its bottom left switch between the formatted text and the raw markdown. It starts as a `# New Issue` heading with the cursor on an empty line below it. The issue is implemented once its text has a title or a description. A first line that is a `# ` heading is the issue's title and the rest is its description; without one the issue is untitled. `claude` starts with the title as a heading followed by the description, and the title names the issue's branch, which is just `issue/<number>` for an untitled issue.

The model, effort and permission mode choices beside the Implement button at the bottom right of the editor pick the model, effort and permission mode `claude` starts with. Each of them falls back to `claude`'s own default when left unpicked, and a new issue starts from the last issue's choice. Every session on the issue starts `claude` with the issue's choice unless given its own, and the commit stage does too, with Sonnet as the model.

Issues are numbered from 1 in the order they are created, and a number is never given out twice, deleted issues included. Implementing an issue cuts the branch `issue/<number>-<title>` from the trunk, and a worktree of the same name under `<target>.worktrees` beside the target.

An open issue is at `/issue/<number>`, which shows the step its status points to. A step you pick is at `/issue/<number>/<step>`, `/issue/3/lint` for instance, and a session at `/issue/<number>/session/<session>`, `/issue/3/session/2`. A picked step stays until the issue's status changes; the URL then goes back to `/issue/<number>`.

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

The numbers follow the list, so Merge is 8 when Rebase is not listed. Setup, format, lint, tests and commit are the issue's stages: each runs in the issue's worktree with its own run and terminal, shows how it ended, and shows its status beside its name. A stage or a session can start whenever you want, even while others run on the issue; only a stage that is already running cannot start again.

The issue opens on the step its status points to: the stage or session that is running, failed or ended last, Review once the tests are through, and Merge, or Rebase while it is listed, once the work is committed.

## Setup

Implementing an issue starts setup, which runs the config's `setup` command in the worktree, so a fresh worktree has its dependencies and build before `claude` sees it. This repository's setup is `pnpm install && pnpm build`, since the template imports `stelisjs` from the worktree's own build. It is skipped when the config sets no `setup`. Once it is done or skipped the issue's first session starts; a failed setup stops there with its output and offers Run again and **Next: Implement**, which starts that session without it. Running setup again later starts no session.

## Sessions

A session is one `claude` working in the issue's worktree. Setup starts the first, an implement session, and the + beside Sessions starts another: Implement issue starts `claude` with the issue text again, Empty session starts `claude` with no prompt for you to drive from the terminal. A session is created by the `StartSession` command, which takes the issue, a kind (`implement`, `empty`, `rebase`), an optional prompt and optional `claude` options; the Rebase step sends it with `rebase`. Sessions are named after their kind, and a repeated kind is numbered: Implement, Implement (2), Rebase, Implement (3). One session runs at a time per issue, and none starts while a stage runs.

`claude` is told not to lint, test or commit. It is interactive and would never end on its own, so the workshop starts it with a Stop hook that posts the `EndTurn` command to `/api/runs/:runId/commands/EndTurn` when the turn ends, with the run that started that `claude` in the path, and the handler records `TurnEnded`. When a run's turn ends, the workshop stops that `claude` and ends the session. Starting or resuming a session puts format, lint, tests and commit back to not started, and once it ends the session shows **Next: Lint**, whatever its kind.

The session's terminal keeps what `claude` printed, and **Resume Claude** reopens the same `claude` session to ask for more. Closing `claude` yourself mid-turn ends the session too, failed unless `claude` exited cleanly, and offers the same resume. Deleting the issue stops a `claude` still running on it. The `ResumeSession` command takes the issue, the session and an optional prompt, and resumes that session's `claude` the same way; a `claude` still open in it is stopped first. Its optional `fixing` names a failed stage, and without a prompt the handler builds the failure prompt from that stage's output.

## Format, lint, tests and commit

1. **Format** runs the config's `format` command, which rewrites the files in the worktree, and is skipped when it is not set.
2. **Lint** runs the config's `lint` command, and is skipped when it is not set.
3. **Tests** does the same with `test`.
4. **Commit** stages every change and starts a Sonnet `claude` with a prompt to commit them, running the repository's hooks. It ends when that `claude`'s turn ends with a clean worktree, and is skipped when the worktree is already clean.

The stages are meant to run in order: a stage that ended shows **Next**. Next on format starts lint, Next on lint starts tests with the `RunStage` command, Next on tests goes to Review, whose Next starts commit, and Next on commit goes to Merge, or to Rebase while it is listed. Any stage can also be started from its page with Run, so commit can follow a session straight away, and Run again repeats a stage that already ran. Starting a stage puts every stage after it back to not started; the stages it jumps over stay not started. `RunStage` takes the issue and the stage, and refuses only while something runs on the issue.

A failed format, lint, tests or commit offers **Send to Claude**, Run again and Next. Send to Claude resumes the `claude` of the session that ran last with the output and a prompt to fix it; when its turn ends you look at what it did and start format again. The stage's last failure stays on its page meanwhile. Run again runs the failed stage once more, and Next goes on past it. The stage keeps the last 256 KiB of what its command printed. The prompt holds the last 20,000 characters of that and names a file with all of it, which every session's `claude` is started with `--add-dir` to read. When `git commit` fails, a pre-commit hook rejecting the changes for instance, the committing `claude` ends its turn with what `git commit` printed, which is what the session gets.

## Review

Review counts the lines the worktree changed since the branch's base, committed or not and new files included, with the `ReadDiff` query, and opens the worktree in VS Code. It also previews the issue: Preview runs the target from the issue's worktree through `scripts/preview.ts`. The script stops the preview that is still running, if any, empties the `previewDatabase` on the workshop's Postgres, then runs the config's `preview` command in the worktree's root with `DATABASE_URL` pointing at that database. It is the same command you would use to start the target by hand, with whatever its config reads from the environment to keep it off the trunk's ports; cd into the app first if it lives in a subdirectory. The terminal below shows what the target prints, and Restart preview runs the command again in place of the preview that is still running.

Review, Rebase and Merge work on the issue's worktree, so they are open from the moment the issue is implemented until it is deleted, and each says so when the worktree's directory is gone.

This repository's `project.config.ts` previews the workshop itself: its `preview` command builds stelis and starts the workshop from the worktree. The `project.config.ts` inside that worktree is the one that runs, and it knows it is a preview because it sits in a linked git worktree, so it serves on 4334 and 4336 and keeps its event log in the preview database, which starts empty on every preview. Its relative `target` resolves inside the worktree, so the previewed workshop manages the worktree's own branch.

## Rebase and merge

Every minute the workshop reads the trunk's head and records `TrunkMoved` when it changed, as a merge does right away. On that, whenever a commit stage ends and whenever a session rebases the branch, it checks each open issue with commits on its branch against the trunk with `git merge-tree`, and records `MergeChecked`. While the branch no longer merges, the issue lists the Rebase step, whose **Rebase** starts a rebase session.

A rebase session runs `scripts/rebase.ts` in the worktree. The script fetches every remote, then rebases the branch onto the trunk, or onto the trunk's upstream when it is ahead, so the issue lands on what was fetched. A rebase that stops on conflicts starts `claude` in the worktree with a prompt to resolve the conflicts and continue the rebase. When its turn ends with no rebase in progress the session ends. When the rebase is still in progress the session keeps running without `claude`, so nothing else starts on the half-rebased worktree, and Resume Claude picks up the conflicts again. Abort rebase runs `git rebase --abort` and fails the session instead. Once the branch merges again the Rebase step is no longer listed, and format is next, as after any session.

The Merge step runs `scripts/merge.ts` in the trunk's checkout. The script runs `git merge --no-edit` with the issue's branch, and the step shows its output in a terminal. The step is disabled until the commit stage is done or skipped, and while the issue lists Rebase. The merge needs a clean worktree, at least one commit on the branch, the trunk checked out and nothing running on the issue. A merge that fails is aborted, so the checkout is left as it was, and the terminal shows why it failed. Merges run one at a time.

The projection folds stelis's own `RunSucceeded` and `RunFailed` events to record how each process ended, so the workflows start the process and nothing more.

## Chat

The chat button in the bottom corner opens the stelis chat widget. A bot is created there from the `claude` template in `bots/claude-template.ts`, which picks its model, effort and allowed tools. The bot runs `claude` in the workshop's own directory and reaches the workshop through the MCP server in `.mcp.json`: it can create an issue with `CreateIssue`, give it a title and description with `WriteIssue`, and read the repository and an issue's diff with `ReadRepository` and `ReadDiff`. Implementing the issue stays with you on the issue page. A turn ends through the `stelis end-session` hook in `.claude/bot-hooks.json`, and a message sent within five minutes resumes the same `claude` session.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives an issue through the flat test harness against a throwaway git repository that `tests/setup.ts` creates and substitutes into a mock of `project.config.ts`. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real, and so do the setup, format, lint and test commands a test sets on the mocked config.
