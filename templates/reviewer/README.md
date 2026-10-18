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
4. Drag over lines and choose **Done**, **Explain** or **Refactor**, or **Add to selection** to gather ranges from several files into one chunk first. Hover the gutter between the two sides for a check beside each change block, which marks the whole block done.
5. Sorted lines appear under their category and stop counting as changes in the **Review** tab: a sorted addition stays as an unmodified line and a sorted deletion disappears, so the file reads as if those changes were accepted. Lines marked done show up in **Done** below the tree, so a file sits in both trees until every change in it is sorted; the review is finished when Review is empty. A file under Done opens as a diff from the old code to the old code with only its done changes applied. Its gutter returns a change block to Review, and **Return to review** does the same for selected lines; a done chunk with nothing left in it is gone. An Explain or Refactor chunk shows a dot: blinking while its session works, green once answered, red if the session ended without an answer. Click the chunk to read the answer beside its lines, or retry a failed one.
6. Press reload after the repository changes. A chunk whose lines no longer match the new diff shows a **stale** badge, keeps its answer, and stops hiding lines from the Review tab.

## How it fits together

| Piece                               | What it does                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events/projection.ts`              | `reviews`, the one fold the page and the handlers share. A request's status comes from the bot session that carries it.                                                                |
| `workflows/load-diff.ts`            | Runs `scripts/review-git.ts` in a terminal and records the snapshot it reports.                                                                                                        |
| `scripts/review-git.ts`             | Writes each part's patch under `.stelis/reviews/` and reports the changed files. Patch text never enters the log.                                                                      |
| `handlers/chunks.ts`                | Records chunks, returns done lines to review, and sends Explain and Refactor chunks to a bot as one JSON line each.                                                                    |
| `handlers/tools.ts`                 | The MCP tools the bots call: `ReadChunk`, `RecordExplanation`, `ProposeRefactor`.                                                                                                      |
| `bots/`                             | The explainer and the refactorer. Both may read the repository and nothing more: the refactorer only proposes a patch.                                                                 |
| `ui/reviewer/shared/patch-model.ts` | Parses a patch, drops or keeps line ranges, and lays out the two sides the Monaco diff editor shows.                                                                                   |
| `ui/reviewer/`                      | One folder per part of the screen: `topbar/`, `sidebar/` (with `review/`, `explain/`, `refactor/`), `main/`, `chat/`. Each component file holds the selectors that read what it shows. |
| `ui/reviewer/store/`                | The page's store: the reducer in `state.ts`, the UI handlers in `handlers.ts`, and selectors shared by several parts of the screen in `selectors.ts`.                                  |

Each bot handles one session at a time. Requests that arrive while a session runs wait for the next one, so explain and refactor requests run in parallel with each other but not with themselves.

## The store

The page keeps all of its state in one store from `createStore`. `commands/commands.ts` declares every command: `command()` for the ones the server handles, `uiCommand()` for the ones the page handles itself, such as `ChooseTab`, `SelectLines` or `ChangePrefs`. `events/events.ts` declares the server's events with `event()` and the page's own with `uiEvent()`. A component calls a command from `useCommands()` and renders what it selects with `useStore(select)`; it never changes state itself.

`ui/reviewer/store/state.ts` folds both kinds of event through one reducer. Server events go through `reviews` from `events/projection.ts`, and the chat panel reads the bots' chats from the same fold. UI events hold what only this page cares about: the selected review, tab and file, the line selection and basket, the preferences, and the patches it has read.

The UI handlers in `ui/reviewer/store/handlers.ts` are where the page's side effects live. `ChangePrefs` and `ResizeSidebar` save to `localStorage` and `RestoreView` reads it back on load, along with the review in the URL hash. `StartReview` sends `OpenReview`, selects the new review and sends `LoadDiff`. `ReadPatches` reads each part's patch with `ReadReviewPatch` and emits the text, which the reducer parses. `SortLines` sends `CreateChunk` and `UnsortLines` sends `ReturnLines`; once either is recorded, the selection and the basket clear. Server commands with nothing to add, such as `RequestExplanation`, go straight to the server, and a rejection shows as a notice at the top.

Selectors are plain functions of the state, so a test folds the log with the same reducer and checks what a tab would show without rendering it.

```sh
pnpm test
pnpm typecheck
```
