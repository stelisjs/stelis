# {{name}}

Review any git repository on this machine. Pick a folder and a mode, read the diff, and mark its lines done or ask an agent about them. The agent is a Claude session that reads the repository and answers with an explanation, a proposed refactor, or both, and the answer comes back next to the code.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:1236. The agent runs `claude` with Opus 5.5, so it has to be on your `PATH` and signed in. Pull request reviews run the GitHub CLI `gh`, which has the same requirement.

## Reviewing

1. Type an absolute repository path in the top bar and pick a mode:
   - **Working tree**: the staged and unstaged changes, untracked files included, as two parts.
   - **One commit**: one commit against its parent.
   - **Between branches**: `base...head`, the changes on `head` since it left `base`.
   - **Pull request**: a GitHub pull request by number; the field suggests the repository's open ones. Loading it runs `gh pr checkout`, so the repository moves to the pull request's branch, and diffs `HEAD` against the base GitHub compares it with, the same changes the pull request's Files tab shows. The agent reads that checkout too.
2. Press open. The diff loads as a workflow run, so it shows up beside the bots' sessions.
3. Pick a file in the tree to see its diff. A pull request review lists the pull request itself above the tree; pick it to read its title, branches and description. The whole file shows by default; the fold button in the top bar hides the unmodified lines.
4. Hover the gutter between the two sides for the buttons beside each change block: a check marks the block **done**, a speech bubble **asks the agent** about it, and **Add selection** under the dots gathers ranges from several files into one chunk. Select lines in the new side of the diff and the same buttons act on the selection instead. Asking opens a question box. **Explain** and **Refactor** above the input fill it with a question of that kind, Explain to start with; edit it or keep it, then press Send (or ⌘↩). The agent answers each question with either an explanation or a proposed patch. Lines in the selection join the next chunk you make, whether done or asked; the counter in the top bar shows how many ranges it holds and clears it.
5. Lines marked done stop counting as changes in the **Review** tab: a done addition stays as an unmodified line and a done deletion disappears, so the file reads as if those changes were accepted. They show up in **Done** below the tree, which you can resize by dragging its top edge, so a file sits in both trees until every change in it is done; the review is finished when Review is empty. A file under Done opens as a diff from the old code to the old code with only its done changes applied. Its gutter returns a change block, or the selected lines, to Review; a done chunk with nothing left in it is gone. Asking about lines leaves them in Review. Each question is listed under **Agent** with a dot: blinking while the session works, green once answered, red if the session ended without an answer. Click one to read the question and the answer beside the whole file, with only the asked lines shown as changes and the unchanged regions folded. A failed one can be retried.
6. Press reload after the repository changes. A chunk whose lines no longer match the new diff shows a **stale** badge, keeps its answer, and stops hiding lines from the Review tab.

## How it fits together

| Piece                               | What it does                                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events/projection.ts`              | `reviews`, the one fold the page and the handlers share. A request's status comes from the bot session that carries it.                                                    |
| `workflows/load-diff.ts`            | Runs `scripts/review-git.ts` in a terminal and records the snapshot it reports.                                                                                            |
| `scripts/review-git.ts`             | Writes each part's patch under `.stelis/reviews/` and reports the changed files. Patch text never enters the log.                                                          |
| `handlers/chunks.ts`                | Records chunks, returns done lines to review, and sends each question to the agent as one JSON line with the chunk's ranges and the prompt.                                |
| `handlers/tools.ts`                 | The MCP tools the agent answers with: `RecordExplanation` and `ProposeRefactor`.                                                                                           |
| `bots/agent.ts`                     | The agent. It may read the repository and nothing more; it chooses between explaining and proposing a patch from the question.                                             |
| `ui/reviewer/shared/patch-model.ts` | Parses a patch, drops or keeps line ranges, and lays out the two sides the Monaco diff editor shows.                                                                       |
| `ui/reviewer/`                      | One folder per part of the screen: `topbar/`, `sidebar/` (with `review/` and `agent/`), `main/`, `chat/`. Each component file holds the selectors that read what it shows. |
| `ui/reviewer/store/`                | The page's store: the reducer in `state.ts`, the UI handlers in `handlers.ts`, and selectors shared by several parts of the screen in `selectors.ts`.                      |

The agent handles one session at a time. Questions that arrive while a session runs wait for the next one.

## The store

The page keeps all of its state in one store from `createStore`. `commands/commands.ts` declares every command: `command()` for the ones the server handles, `uiCommand()` for the ones the page handles itself, such as `ChooseTab`, `OpenQuestion` or `ChangePrefs`. `events/events.ts` declares the server's events with `event()` and the page's own with `uiEvent()`. A component calls a command from `useCommands()` and renders what it selects with `useStore(select)`; it never changes state itself.

`ui/reviewer/store/state.ts` folds both kinds of event through one reducer. Server events go through `reviews` from `events/projection.ts`, and the chat panel reads the bots' chats from the same fold. UI events hold what only this page cares about: the selected review, tab and file, the open question and the selection, the preferences, and the patches it has read.

The UI handlers in `ui/reviewer/store/handlers.ts` are where the page's side effects live. `ChangePrefs`, `ResizeSidebar` and `ResizeDone` save to `localStorage` and `RestoreView` reads it back on load, along with the review in the URL hash. `StartReview` sends `OpenReview`, selects the new review and sends `LoadDiff`. `ReadPatches` reads each part's patch with `ReadReviewPatch` and emits the text, which the reducer parses. `SortLines` sends `CreateChunk`, with the question as its `prompt` when the chunk goes to the agent, and `UnsortLines` sends `ReturnLines`; once either is recorded, the question box and the selection clear. Server commands with nothing to add, such as `AskAgent`, go straight to the server, and a rejection shows as a notice at the top.

Selectors are plain functions of the state, so a test folds the log with the same reducer and checks what a tab would show without rendering it.

```sh
pnpm test
pnpm typecheck
```
