# {{name}}

Review any git repository on this machine. Pick a folder and a mode, read the diff, and sort its lines into categories. Lines you sort into **Explain** or **Refactor** go to a Claude session, and what it records comes back next to the code.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:1236. The bots run `claude`, so it has to be on your `PATH` and signed in.

## Reviewing

1. Type an absolute repository path in the top bar and pick a mode:
   - **Working tree**: the staged and unstaged changes, untracked files included, as two parts.
   - **One commit**: one commit against its parent.
   - **Between branches**: `base...head`, the changes on `head` since it left `base`.
2. Press open. The diff loads as a workflow run, so it shows up beside the bots' sessions.
3. Pick a file in the tree to see its diff. The whole file shows by default; the fold button in the top bar hides the unmodified lines.
4. Drag over lines and choose **Done**, **Explain** or **Refactor**, or **Add to selection** to gather ranges from several files into one chunk first.
5. Sorted lines appear under their category and stop counting as changes in the **Review** tab: a sorted addition stays as an unmodified line and a sorted deletion disappears, so the file reads as if those changes were accepted. Lines marked done show up in **Done** below the tree, so a file sits in both trees until every change in it is sorted; the review is finished when Review is empty. A file under Done opens read-only as a diff from the old code to the old code with only its done changes applied, and moving a done chunk back to Review reopens those lines. An Explain or Refactor chunk shows a dot: blinking while its session works, green once answered, red if the session ended without an answer. Click the chunk to read the answer beside its lines, or retry a failed one.
6. Press reload after the repository changes. A chunk whose lines no longer match the new diff shows a **stale** badge, keeps its answer, and stops hiding lines from the Review tab.

## How it fits together

| Piece                               | What it does                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events/projection.ts`              | `reviews`, the one fold the UI and the handlers share. A request's status comes from the bot session that carries it.                                                                                                                                                                                                                       |
| `workflows/load-diff.ts`            | Runs `scripts/review-git.ts` in a terminal and records the snapshot it reports.                                                                                                                                                                                                                                                             |
| `scripts/review-git.ts`             | Writes each part's patch under `.stelis/reviews/` and reports the changed files. Patch text never enters the log.                                                                                                                                                                                                                           |
| `handlers/chunks.ts`                | Records chunks and sends Explain and Refactor chunks to a bot as one JSON line each.                                                                                                                                                                                                                                                        |
| `handlers/tools.ts`                 | The MCP tools the bots call: `ReadChunk`, `RecordExplanation`, `ProposeRefactor`.                                                                                                                                                                                                                                                           |
| `bots/`                             | The explainer and the refactorer. Both may read the repository and nothing more: the refactorer only proposes a patch.                                                                                                                                                                                                                      |
| `ui/reviewer/shared/patch-model.ts` | Parses a patch, drops or keeps line ranges, and lays out the two sides the Monaco diff editor shows.                                                                                                                                                                                                                                        |
| `ui/reviewer/`                      | One folder per part of the screen: `topbar/`, `sidebar/` (with `review/`, `explain/`, `refactor/`), `main/`, `chat/`. Each component file holds the hooks that read what it shows.                                                                                                                                                          |
| `ui/reviewer/store/`                | One `useReducer` store: every UI action in `actions.ts`, the reducer in `reducer.ts`, shared hooks in `hooks.ts`, and the command functions in `commands.ts`. Events and UI actions go through the same reducer. `use-state.ts` has `useState(reducer, [events])`, which lets a component fold its own state from just the events it lists. |

The command functions send commands and dispatch only what the outcome means for the UI, such as a failure to show. Reviews and chunks change when their events arrive from the log.

Each bot handles one session at a time. Requests that arrive while a session runs wait for the next one, so explain and refactor requests run in parallel with each other but not with themselves.

```sh
pnpm test
pnpm typecheck
```
