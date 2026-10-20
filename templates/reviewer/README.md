# {{name}}

Review a GitHub repository, or the uncommitted changes in a repository on this machine. Pick a repository and a mode, read the diff, and mark its lines done or ask an agent about them. The agent is a Claude session that reads the repository and answers with an explanation, a proposed refactor, or both, and the answer comes back next to the code.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:1236. The agent runs `claude` with Opus 5.5, so it has to be on your `PATH` and signed in. Reviews of GitHub repositories run the GitHub CLI `gh`, which has the same requirement.

## The reviewing directory

Every review of a GitHub repository gets a folder of its own under one reviewing directory, `~/reviews` unless `REVIEWS_DIR` names another (`reviewsDir` in `config.ts`):

```
~/reviews/overleaf/overleaf/
  .repo/              the clone, shared by the folders beside it
  pr-1234/            pull request #1234
  main...my-fix/      the changes on my-fix since it left main
  commit-a1b2c3d/     one commit
```

The first review of a repository clones it with `gh repo clone`; each review's folder is a `git worktree` of that clone, checked out at the code under review. Loading a diff fetches the clone first, so reload moves a pull request's or a branch's folder to its newest commit. Opening the same pull request, range or commit again uses the same folder. The diff, the language server behind ⌘-click and the agent all read the review's folder, never your own checkout. A working tree review is the exception: it reads, and later writes, the repository you name.

## Reviewing

1. Name the repository in the top bar, `owner/name` or its GitHub URL, and pick a mode:
   - **Working tree**: the staged and unstaged changes of a repository on this machine, untracked files included, as two parts. This mode takes an absolute path instead.
   - **One commit**: one commit against its parent.
   - **Between branches**: `base...head`, the changes on `head` since it left `base`.
   - **Pull request**: a GitHub pull request by number, diffed against the base GitHub compares it with, the same changes the pull request's Files tab shows.

   The fields suggest the repository's newest branches, the latest commits on its default branch and its open pull requests.

2. Press open. The diff loads as a workflow run, so it shows up beside the bots' sessions.
3. Pick a file in the tree to see its diff. A pull request review lists the pull request itself above the tree; pick it to read its title, branches and description. The whole file shows by default; the fold button in the top bar hides the unmodified lines.
4. Hover the gutter between the two sides for the buttons beside each change block: a check marks the block **done**, a back arrow returns a done block to review, a speech bubble **asks the agent** about it, and **Add selection** under the dots gathers ranges from several files into one chunk. Each block shows only the buttons that apply to it, so a done block has the back arrow in place of the check. Select lines in the new side of the diff and the same buttons act on the selection instead. Asking opens a question box. **Explain** and **Refactor** above the input fill it with a question of that kind, Explain to start with; edit it or keep it, then press Send (or ⌘↩). The agent answers each question with either an explanation or a proposed patch. Lines in the selection join the next chunk you make, whether done or asked; the counter in the top bar shows how many ranges it holds and clears it.
5. Lines marked done stay in the diff without their green or red background, with a green or red bar in the gutter to show they changed. Once every added line of a change is done, the lines it removed count as done too. A file whose every change is done stays in the tree, greyed out with a check beside it, and the count on the **Review** tab is the number of files that still have changes to read; the review is finished when it reaches zero. The back arrow on a done change block, or on selected done lines, sends them back to review; a done chunk with nothing left in it is gone. Asking about lines leaves them in review. Each question is listed under **Agent** with a dot: blinking while the session works, green once answered, red if the session ended without an answer. Click one to read the question and the answer beside the whole file, with only the asked lines shown as changes and the unchanged regions folded. A failed one can be retried.
6. ⌘-click a name in a diff (Ctrl-click off macOS) to read its definition, the way VS Code does. The reviewer asks a language server, `typescript-language-server` for TypeScript and JavaScript, where the name under the cursor is defined, and opens that file over the diff with the definition highlighted. The file you clicked is read as the side you clicked it on, the new code or the old; every other file comes from the review's folder, which holds the code under review. The folder has no installed dependencies, so names imported from packages have no definition to go to. When there are several definitions, such as overloads, they are listed beside it. ⌘-click inside it to go further; Escape or the back arrow returns one step and the cross returns to the diff. Other languages need their server added to `LANGUAGE_SERVERS` in `handlers/language-server.ts`.
7. Press reload after the repository changes. A chunk whose lines no longer match the new diff shows a **stale** badge, keeps its answer, and stops hiding lines from the Review tab.

## How it fits together

| Piece                               | What it does                                                                                                                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events/projection.ts`              | `reviews`, the one fold the page and the handlers share. A request's status comes from the bot session that carries it.                                                                                                     |
| `workflows/load-diff.ts`            | Runs `scripts/review-git.ts` in a terminal and records the snapshot it reports.                                                                                                                                             |
| `scripts/review-git.ts`             | Clones the repository and checks the review's folder out when the review needs one, writes each part's patch under `.stelis/reviews/` and reports the changed files. Patch text never enters the log.                       |
| `handlers/chunks.ts`                | Records chunks, returns done lines to review, and sends each question to the agent as one JSON line with the chunk's ranges and the prompt.                                                                                 |
| `handlers/source.ts`                | `FindDefinitions`: reads the clicked file from the git tree its side of the diff came from (a commit, the index or the working tree) and returns what the language server reports, with the text of each file it points to. |
| `handlers/language-server.ts`       | Starts one language server per repository on the first lookup and talks LSP to it over stdio.                                                                                                                               |
| `handlers/tools.ts`                 | The MCP tools the agent answers with: `RecordExplanation` and `ProposeRefactor`.                                                                                                                                            |
| `bots/agent.ts`                     | The agent. It may read the review's folder and nothing more; it chooses between explaining and proposing a patch from the question.                                                                                         |
| `ui/reviewer/shared/patch-model.ts` | Parses a patch, drops or keeps line ranges, and lays out the two sides the Monaco diff editor shows.                                                                                                                        |
| `ui/reviewer/`                      | One folder per part of the screen: `topbar/`, `sidebar/` (with `review/` and `agent/`), `main/`, `chat/`. Each component file holds the selectors that read what it shows.                                                  |
| `ui/reviewer/store/`                | The page's store: the reducer in `state.ts`, the UI handlers in `handlers.ts`, and selectors shared by several parts of the screen in `selectors.ts`.                                                                       |

The agent handles one session at a time. Questions that arrive while a session runs wait for the next one.

## The store

The page keeps all of its state in one store from `createStore`. `commands/commands.ts` declares every command: `command()` for the ones the server handles, `uiCommand()` for the ones the page handles itself, such as `ChooseTab`, `OpenQuestion` or `ChangePrefs`. `events/events.ts` declares the server's events with `event()` and the page's own with `uiEvent()`. A component calls a command from `useCommands()` and renders what it selects with `useStore(select)`; it never changes state itself.

`ui/reviewer/store/state.ts` folds both kinds of event through one reducer. Server events go through `reviews` from `events/projection.ts`, and the chat panel reads the bots' chats from the same fold. UI events hold what only this page cares about: the selected review, tab and file, the open question and the selection, the preferences, and the patches it has read.

The UI handlers in `ui/reviewer/store/handlers.ts` are where the page's side effects live. `ChangePrefs` and `ResizeSidebar` save to `localStorage` and `RestoreView` reads it back on load, along with the review in the URL hash. `StartReview` sends `OpenReview`, selects the new review and sends `LoadDiff`. `ReadPatches` reads each part's patch with `ReadReviewPatch` and emits the text, which the reducer parses. `SortLines` sends `CreateChunk`, with the question as its `prompt` when the chunk goes to the agent, and `UnsortLines` sends `ReturnLines`; once either is recorded, the question box and the selection clear. Server commands with nothing to add, such as `AskAgent`, go straight to the server, and a rejection shows as a notice at the top.

Selectors are plain functions of the state, so a test folds the log with the same reducer and checks what a tab would show without rendering it.

```sh
pnpm test
pnpm typecheck
```
