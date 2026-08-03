# {{name}}

An [orchid](https://www.npmjs.com/package/event-orchid) project: the development
workflow as an event log. A GitHub issue labeled `orchid` becomes a branch, the
branch is rebased, linted and tested by agent sessions a human launches, and it
comes out the other side ready for review.

## Run it

```
pnpm install
docker compose up -d      # postgres, for the event log
GITHUB_REPO=owner/repo pnpm orchid start
```

```
orchid server    http://localhost:1234    (api + sse firehose)
dashboard        http://localhost:1235
issues           http://localhost:1236
```

The watcher needs `gh` on your PATH (it uses your existing login), or a
`GITHUB_TOKEN` with read access to the repository's issues.

## The golden path

1. **Label an issue `orchid`** on the repository named by `GITHUB_REPO`. Within
   30 seconds the `githubWatcher` feeder emits `IssueReady`. It rebuilds its
   seen-set from its own past `IssueReady` events, so a restart does not re-emit.
2. **`IssueReady` spawns `implementIssue`**, a two-state pipeline whose only job is
   to dispatch the `implementBranch` task. That dispatch is what makes the work
   *pending* — nothing runs it yet. A dispatch has to come from somewhere and a UI
   can only emit events and complete tasks, so it comes from a pipeline.
3. **Work it in a session**, in a checkout of the repository the issue belongs to:

   ```
   cd ../the-repo
   orchid tasks                   # what is waiting, and the command that takes it
   orchid claim                   # claim the oldest one and paste its prompt into a session
   ```

   `claim` infers `owner`/`repo`/`branch` from the checkout, so a session started in
   the right repository picks up the right work.
4. **Answer its questions.** Inside the session the agent runs
   `orchid ask --task <id> --q <key>="…"` and blocks. The question shows up on the
   dashboard and on the issues UI — one form, a field per key. Answering completes
   the ask and the same session continues with its context intact. From a terminal
   the same thing is `orchid answer <ask-id> --<key> "…"`.
5. **`orchid success --task <id> --data '{"branch": "…"}'`** emits
   `BranchImplemented`, which spawns `finishBranch`:
   `rebasing → linting → testing → done`. Each state dispatches its task on entry
   and waits for the outcome, so steps 3 and 4 repeat three more times — `rebase`,
   then `lint`, then `test`.
6. **`ReadyForReview`.** The `done` state announces it. A stage that reports a real
   failure (`orchid fail --task <id> --data '{"reason": "…"}'`) takes the machine to
   `failed`, which announces `PipelineFailed` naming the stage that lost.

Every step is a fact in one log: the dashboard shows the task board, the pipeline
instances with their current state, and the whole event log with its lineage. The
issues UI folds the same log into a board per issue.

## The worker-loop pattern

Manual-first does not mean one task per session. A single claude session can poll
for work with claude code's `/loop` skill — every minute it claims whatever is
pending for this repository, farms the work out to a subagent, and reports back:

```
cd the-repo
claude "/loop 1m Check for pending orchid work: run \`orchid claim\`. It auto-filters to
this repo's owner/repo/branch from git context. If it exits non-zero there is no work
right now — do nothing this round and keep looping; a task may appear later.
Otherwise note the task id and generated prompt from its
output, and spawn a subagent to carry out that prompt in this repository. If the subagent
hits questions only a human can answer, run
\`orchid ask --task <id> --q <key>=\"<question>\"\`
with every outstanding question in the one call — it prints an ask id and blocks until a
human answers (if the call times out, resume with \`orchid wait <ask-id>\`) —
then pass the answers back to the subagent and let it continue. When the work is done and
verified, run \`orchid success --task <id> --data '{...}'\` (fix and retry if schema
validation rejects it); if it cannot be completed, run
\`orchid fail --task <id> --data '{\"reason\": \"...\"}'\`. Handle one task per iteration."
```

The loop never exits on its own — an empty poll just means "nothing yet", and it
checks again a minute later. The human is still the scheduler, having started it
and being able to stop it, but the claiming, working, asking and reporting are
hands-off.

## Layout

```
config.ts                  what this project declares to orchid
events/events.ts           the event registry — nothing outside it can be appended
tasks/tasks.ts             the four work items, and the prompt each carries
pipelines/implementIssue   IssueReady → dispatch implementBranch
pipelines/finishBranch     BranchImplemented → rebase → lint → test → ready
feeders/githubWatcher.ts   polls issues labeled `orchid`, emits IssueReady
ui/issues/                 a React app: the board, the open questions, the diffs
```

Asking is not in any of it. An ask is a task the framework ships, dispatched by
`orchid ask` from inside a session against the task that raised it; the asking task
stays `running` while it waits, so no pipeline needs a state for "waiting on a
human". The issues UI answers one with `succeed` — the same primitive the dashboard
uses, because the dashboard is a UI like any other.
