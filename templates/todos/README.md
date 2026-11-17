# {{name}}

A todo list whose React state is built the same way as the server's: components dispatch commands, handlers turn commands into events, and one `useReducer` folds the events into state.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:1236. Add todos, tick them off, edit them, and archive them.

## Two kinds of commands, one shape

Some state belongs in the log: the todos themselves, shared by every tab and kept across restarts. Some state only matters to one open page: which todo is being edited, which filter is picked, the last error. Both kinds are declared in the same two files. `commands/commands.ts` holds every command: `command()` declares one the server handles, `uiCommand()` one the page handles itself. `events/events.ts` holds every event: `event()` declares one the server appends to the log, `uiEvent()` one the page folds and never sends. The server registers each file as a whole and skips the UI definitions.

Handlers have one shape on both sides. `defineHandler` in `handlers/todos.ts` pairs a server command with a handler that gets `{ payload }` and a context with `getState`, `emit` and `send`. `defineUiHandler` in `ui/todos/handlers.ts` pairs a UI command with a handler that gets the same `{ payload }` and a context with `emit`, which feeds a UI event to the page's reducer, and `send`, which forwards a command to the server. A throw in either rejects the command.

| Piece    | Server (in the log)    | UI (in the page)       |
| -------- | ---------------------- | ---------------------- |
| Commands | `commands/commands.ts` | `commands/commands.ts` |
| Events   | `events/events.ts`     | `events/events.ts`     |
| Handlers | `handlers/todos.ts`    | `ui/todos/handlers.ts` |
| Reducer  | `events/projection.ts` | `ui/todos/state.ts`    |

## Walking through an edit

1. The **Edit** button dispatches `StartEditing`. `ui/todos/handlers.ts` has a handler for it, so the store runs it in the page. The handler emits `EditingStarted`.
2. The store passes `EditingStarted` to the reducer, which sets `editing` to that todo. The row turns into a form.
3. **Save** dispatches `EditTodo`. No UI handler knows it, so the store sends it to the server. `handlers/todos.ts` checks that the todo exists and is not archived, then appends `TodoEdited`.
4. `TodoEdited` reaches every open page through the event stream. The same reducer applies it to the todo and, in the page that was editing it, clears `editing`, so the form closes.
5. If the command is rejected or fails, or a UI handler throws, the store emits `CommandFailed` in the page that sent it, and the reducer shows the reason until **Dismiss** dispatches `DismissError`.

A component never calls the server or changes state itself: it calls a command from `useCommands()` with its payload and renders what it selects from `state` with `useStore(select)`. `useCommands()` exposes every export of `commands/commands.ts` as a function, so `EditTodo({ todoId, text })` and `CancelEditing()` are the whole API, and a command without fields can be passed straight to an event prop, as in `onClick={CancelEditing}`.

## The store

`ui/todos/store.ts` calls `createStore` from `stelisjs/react` with the commands, the UI handlers, the events the reducer folds, the initial state, the reducer and the event that reports a failure. It returns `StoreProvider`, which `main.tsx` renders, `useStore()` and `useCommands()`:

- The provider holds the state and passes every server event the reducer knows to it as it arrives.
- Every `uiCommand()` in `commands/commands.ts` must have a handler, so a UI command can never reach the server by mistake.
- Each command in `commands/commands.ts` becomes a function on the store. Calling one builds the command with `create`, runs its UI handler, whose `emit` passes each event to the reducer, or sends the command to the server when no UI handler owns it. The server answers as soon as the command is in the log, with a receipt that carries its id, and the store then follows that id through the event stream.
- `failed: CommandFailed` is the event the store emits when a command the page sent is rejected or fails, or a UI handler throws. The reason comes from the log: `stelis.CommandRejected` when the handler throws before it appends, and `stelis.CommandFailed` when it throws after it appends. A check at the top of a handler and a throw an hour into it reach the page the same way. A handler stelis cancelled fails its command without a notice.
- `useStore(select)` returns what `select` picks from `state` and re-renders the component only when that value changes, so `useStore((state) => state.filter)` ignores edits. Wrapping the selector in `useShallow`, as `App.tsx` does, lets it return an object, which re-renders only when one of its values changes. `useStore()` with no selector returns the whole state and re-renders on every change.
- `useCommands()` returns the command functions without subscribing to `state`. Each carries the `status` of that component's latest call:

  | `status`       | The store knows it from                                                                     |
  | -------------- | ------------------------------------------------------------------------------------------- |
  | `idle`         | the component has not called the command                                                    |
  | `sending`      | the request is in progress, or the command's UI handler is running                          |
  | `acknowledged` | the receipt came back: the command is in the log                                            |
  | `succeeded`    | `stelis.CommandHandled` for the command, or its UI handler returned                         |
  | `failed`       | `stelis.CommandRejected` or `stelis.CommandFailed` for the command, or its UI handler threw |

  `isSending` is `status === "sending"`. `isInFlight` is true while any of the component's calls is sending or acknowledged, so a command stays in flight for as long as its handler runs, however long that is, and a command nothing handles stays acknowledged. `isIdle` is its opposite. A status changes when the reducer folds the entry that decides it, so a spinner keyed on it clears in the render that shows the result. The functions are bound to the component, so another component calling the same command never shows here, and the hook re-renders only when the status of one of its own commands changes. Statuses live in the tab and start again at `idle` on a reload; state that should survive a reload or show in every tab belongs in a projection.

- `App.tsx` re-renders whenever `todos` changes, and `TodoItem` is wrapped in `memo`, so only the rows whose todo changed render again: the reducer keeps every other todo object as it was.

UI events are never stored, so a reload starts with the default filter and nothing being edited, then replays the server's events to rebuild the todos.

`ui/todos/state.ts` declares `StoreEvent`, the union of `TodoEvent` from `events/projection.ts` and the UI events, and the reducer over it. The reducer handles the UI events itself and hands every server event to `todos`, the same projection the server handlers read with `getState` to check a command.

```sh
pnpm test
pnpm typecheck
```

Every test is a scenario: one file per test in `tests/scenarios/`, each default-exporting a plain object that `tests/scenarios.setup.ts` turns into a test. `pnpm test` runs each one in the test process, through the store from `ui/todos/store.ts` with no browser (`tests/store.setup.ts`). `pnpm test:e2e` runs the same files in Chromium (`tests/e2e/setup.ts`): `setupPage` serves the app from an in-memory log, no Postgres needed, serves `ui/todos` against it and opens the page, so the components render and their effects run. It needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.

```ts
export default {
  description: "completes and archives a todo",
  given: [TodoAdded.create({ todoId, text: "Buy milk" })],
  when: [CompleteTodo.create({ todoId }), ArchiveTodo.create({ todoId })],
  expectProjection: [todoList, [{ todoId, completed: true, archived: true }]],
} satisfies Scenario;
```

| Key                | Meaning                                                              |
| ------------------ | -------------------------------------------------------------------- |
| `description`      | The name of the test                                                 |
| `given`            | Events in the log before the scenario starts                         |
| `when`             | Commands the page dispatches, in order, server and UI commands alike |
| `rejected`         | The reason the last `when` command must be rejected with             |
| `expectProjection` | `[projection, expected]`: a server projection, folded over the log   |
| `expectUiState`    | The state of the page's store; `satisfies Scenario<State>` types it  |

Both expectations match only what they name. A command that needs an id an earlier command returned starts from `given` instead: the events the earlier command appends, with an id of your own. A check between two commands is two scenarios, the second with a longer `given`.

```sh
pnpm test                                       # every scenario, in the test process
pnpm test:e2e                                   # every scenario, in Chromium
pnpm record                                     # every scenario in Chromium, with screenshots
pnpm record tests/scenarios/adds-a-todo.ts      # only this one
pnpm record $(git diff --name-only --relative --diff-filter=d main -- tests/scenarios)
```

A recording is one screenshot after each `when` command, in `.stelis/recordings/<scenario file name>/`: `01-CompleteTodo.png`, `02-ArchiveTodo.png`. Screenshot `i + 1` shows what `when[i]` produced.
