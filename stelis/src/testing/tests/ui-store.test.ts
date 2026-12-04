import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  command,
  uiCommand,
} from "../../core/eventsourcing/definitions/command.js";
import { event, uiEvent } from "../../core/eventsourcing/definitions/event.js";
import { eventUnion } from "../../core/eventsourcing/definitions/event-union.js";
import { projection } from "../../core/eventsourcing/definitions/projection.js";
import { defineUiHandler } from "../../core/eventsourcing/definitions/ui-handler.js";
import { defineHandler } from "../../core/runs/definitions/reaction.js";
import {
  CloseChat,
  ShowChat,
} from "../../core/system/commands/stelis-commands.js";
import { createStore } from "../../react/store.js";
import {
  dispatch,
  emit,
  expectRejected,
  expectUiState,
  given,
  play,
  setupApp,
} from "../harness.js";
import { local } from "../../core/config/definitions/api.js";

const AddNote = command("AddNote", z.object({ text: z.string() }));
const ImportNote = command("ImportNote", z.object({ text: z.string() }));
const SelectNote = uiCommand("SelectNote", z.object({ text: z.string() }));
const AddAndSelect = uiCommand("AddAndSelect", z.object({ text: z.string() }));
const NoteAdded = event("NoteAdded", z.object({ text: z.string() }));
const NoteSelected = uiEvent("NoteSelected", z.object({ text: z.string() }));
const Failed = uiEvent("Failed", z.object({ reason: z.string() }));

interface State {
  notes: string[];
  selected?: string;
  error?: string;
}

const StoreEvent = eventUnion(NoteAdded, NoteSelected, Failed);

const store = createStore({
  commands: { AddNote, SelectNote, AddAndSelect },
  handlers: [
    defineUiHandler({
      trigger: SelectNote,
      handler: async ({ payload }, { emit }) => {
        await emit(NoteSelected.create(payload));
      },
    }),
    defineUiHandler({
      trigger: AddAndSelect,
      handler: async ({ payload }, { emit, sendCommand }) => {
        await sendCommand(AddNote.create(payload));
        await emit(NoteSelected.create(payload));
      },
    }),
  ],
  events: StoreEvent,
  initial: { notes: [] } as State,
  reduce: (state, entry: z.infer<typeof StoreEvent>): State => {
    switch (entry.type) {
      case "NoteAdded":
        return { ...state, notes: [...state.notes, entry.payload.text] };
      case "NoteSelected":
        return { ...state, selected: entry.payload.text };
      case "Failed":
        return { ...state, error: entry.payload.reason };
    }
  },
  failed: Failed,
});

const notes = projection([NoteAdded], {
  initial: (): string[] => [],
  reduce: (state, entry) =>
    NoteAdded.is(entry) ? [...state, entry.payload.text] : state,
});

setupApp(
  {
    api: local({ db: "postgres://unused" }),
    events: { NoteAdded },
    commands: { AddNote, ImportNote },
    handlers: [
      defineHandler({
        trigger: ImportNote,
        handler: async ({ payload }, { emit }) => {
          await emit(NoteAdded.create(payload));
        },
      }),
      defineHandler({
        trigger: AddNote,
        handler: async ({ payload }, { emit }) => {
          if (payload.text === "") {
            throw new Error("A note needs text.");
          }
          await emit(NoteAdded.create(payload));
        },
      }),
    ],
  },
  { beforeEach, afterEach },
  { store },
);

test("a UI command runs its UI handler in this process", async () => {
  await dispatch(SelectNote, { text: "Buy milk" });
  await expectUiState<State>({ selected: "Buy milk" });
});

test("a UI handler gets the end of the server command it sends", async () => {
  await dispatch(AddAndSelect, { text: "Buy milk" });
  await expectUiState<State>({ notes: ["Buy milk"], selected: "Buy milk" });
});

test("events appended to the log reach the store", async () => {
  await emit(NoteAdded, { text: "Buy bread" });
  await expectUiState<State>({ notes: ["Buy bread"] });
});

test("a rejected server command reaches the store's failed event", async () => {
  await expectRejected(AddNote, { text: "" }, "A note needs text.");
  await expectUiState<State>({ error: "A note needs text." });
});

test("a scenario plays through the store", async () => {
  await play({
    description: "adds and selects a note",
    given: [NoteAdded.create({ text: "Buy bread" })],
    when: [
      AddNote.create({ text: "Buy milk" }),
      SelectNote.create({ text: "Buy milk" }),
    ],
    expectProjection: [notes, ["Buy bread", "Buy milk"]],
    expectUiState: { notes: ["Buy bread", "Buy milk"], selected: "Buy milk" },
  });
});

test("a scenario navigates the chat widget beside the app's store", async () => {
  await play({
    description: "selects a note and opens the plugin settings",
    when: [
      SelectNote.create({ text: "Buy milk" }),
      ShowChat.create({ screen: "settings", plugin: "discord" }),
      CloseChat.create({}),
    ],
    expectUiState: { selected: "Buy milk" },
  });
});

test("a server command the store does not send goes to the app directly", async () => {
  await dispatch(ImportNote, { text: "Buy eggs" });
  await play({
    description: "imports a note",
    when: [ImportNote.create({ text: "Buy flour" })],
    expectProjection: [notes, ["Buy eggs", "Buy flour"]],
    expectUiState: { notes: ["Buy eggs", "Buy flour"] },
  });
});

test("a seeded server read cannot reach the store", () => {
  expect(() => given(notes, ["Buy bread"])).toThrow(
    "the UI store folds the log",
  );
});
