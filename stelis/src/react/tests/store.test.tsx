// @vitest-environment happy-dom

import { useState } from "react";
import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { command, uiCommand } from "../../core/events/command.js";
import { event, uiEvent } from "../../core/events/event.js";
import { eventUnion } from "../../core/events/event-union.js";
import { defineUiHandler } from "../../core/events/ui-handler.js";
import { StelisProvider } from "../provider.js";
import { createStore } from "../store.js";

const AddNote = command("AddNote", z.object({ text: z.string() }));
const SelectNote = uiCommand("SelectNote", z.object({ noteId: z.string() }));
const ClearSelection = uiCommand("ClearSelection", z.object({}));
const commands = { AddNote, SelectNote, ClearSelection };

const NoteAdded = event("NoteAdded", z.object({ noteId: z.string(), text: z.string() }));
const NoteSelected = uiEvent("NoteSelected", z.object({ noteId: z.string() }));
const SelectionCleared = uiEvent("SelectionCleared", z.object({}));
const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));

const NoteEvent = eventUnion(NoteAdded);
const StoreEvent = eventUnion(NoteEvent, NoteSelected, SelectionCleared, CommandFailed);

interface State {
  notes: string[];
  selected?: string;
  error?: string;
}

const initial: State = { notes: [] };

function reduce(state: State, e: z.infer<typeof StoreEvent>): State {
  switch (e.type) {
    case "NoteAdded":
      return { ...state, notes: [...state.notes, e.payload.text] };
    case "NoteSelected":
      return { ...state, selected: e.payload.noteId };
    case "SelectionCleared":
      return { ...state, selected: undefined };
    case "CommandFailed":
      return { ...state, error: e.payload.reason };
  }
}

const selectNote = defineUiHandler({
  trigger: SelectNote,
  handler: async ({ payload }, { emit }) => {
    await emit(NoteSelected.create({ noteId: payload.noteId }));
  },
});

const clearSelection = defineUiHandler({
  trigger: ClearSelection,
  handler: async (_, { emit }) => {
    await emit(SelectionCleared.create({}));
  },
});

const { StoreProvider, useStore } = createStore({
  commands,
  handlers: [selectNote, clearSelection],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});

function Notes() {
  const { state, AddNote, SelectNote, ClearSelection } = useStore();
  return (
    <>
      <p data-testid="notes">{state.notes.join(",")}</p>
      <p data-testid="selected">{state.selected ?? "none"}</p>
      <p data-testid="error">{state.error ?? ""}</p>
      <button data-testid="add" onClick={() => AddNote({ text: "x" })} />
      <button data-testid="select" onClick={() => SelectNote({ noteId: "n-1" })} />
      <button data-testid="clear" onClick={ClearSelection} />
    </>
  );
}

function App({ url = "http://stelis.test" }: { url?: string }) {
  return (
    <StelisProvider url={url}>
      <StoreProvider>
        <Notes />
      </StoreProvider>
    </StelisProvider>
  );
}

const realFetch = globalThis.fetch;
let mounted: Mounted | undefined;

function text(testid: string): string {
  return mounted?.container.querySelector(`[data-testid="${testid}"]`)?.textContent ?? "";
}

function press(testid: string): Promise<void> {
  return click(mounted?.container.querySelector(`[data-testid="${testid}"]`) ?? null);
}

function serverAnswers(status: "done" | "rejected", reason?: string) {
  const sent: { url: string; body: unknown }[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    const command = { ...envelope(1, "AddNote", { text: "x" }), kind: "command" };
    return Response.json({ command, status, caused: [], reason });
  }) as typeof fetch;
  return sent;
}

beforeEach(() => {
  MockEventSource.install();
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  globalThis.fetch = realFetch;
});

test("folds the server's events of the union's types through the reducer", async () => {
  mounted = await mount(<App />);
  MockEventSource.last.deliver(
    envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }),
    envelope(2, "SomethingElse"),
    envelope(3, "NoteAdded", { noteId: "n-2", text: "b" }),
  );
  await settle();

  expect(text("notes")).toBe("a,b");
});

test("a UI command runs in the page and never reaches the server", async () => {
  const sent = serverAnswers("done");
  mounted = await mount(<App />);

  await press("select");
  await settle();
  expect(text("selected")).toBe("n-1");

  await press("clear");
  await settle();
  expect(text("selected")).toBe("none");
  expect(sent).toEqual([]);
});

test("a server command is sent and awaited, and a rejection becomes the failed event", async () => {
  const sent = serverAnswers("rejected", "Notes are read-only.");
  mounted = await mount(<App />);

  await press("add");
  await settle();

  expect(sent).toEqual([
    {
      url: "http://stelis.test/api/commands?await=1",
      body: { type: "AddNote", payload: { text: "x" }, origin: "ui" },
    },
  ]);
  expect(text("error")).toBe("Notes are read-only.");
});

test("a UI handler's throw becomes the failed event", async () => {
  const failing = defineUiHandler({
    trigger: SelectNote,
    handler: async () => {
      throw new Error("No such note.");
    },
  });
  const store = createStore({
    commands,
    handlers: [failing, clearSelection],
    events: StoreEvent,
    initial,
    reduce,
    failed: CommandFailed,
  });
  function Failing() {
    const { state, SelectNote } = store.useStore();
    return (
      <>
        <p data-testid="error">{state.error ?? ""}</p>
        <button data-testid="select" onClick={() => SelectNote({ noteId: "n-1" })} />
      </>
    );
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <store.StoreProvider>
        <Failing />
      </store.StoreProvider>
    </StelisProvider>,
  );

  await press("select");
  await settle();

  expect(text("error")).toBe("No such note.");
});

test("without a failed event, a failure is logged", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  serverAnswers("rejected", "Notes are read-only.");
  const store = createStore({
    commands,
    handlers: [selectNote, clearSelection],
    events: StoreEvent,
    initial,
    reduce,
  });
  function Adder() {
    const { AddNote } = store.useStore();
    return <button data-testid="add" onClick={() => AddNote({ text: "x" })} />;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <store.StoreProvider>
        <Adder />
      </store.StoreProvider>
    </StelisProvider>,
  );

  await press("add");
  await settle();

  expect(errors).toHaveBeenCalledWith("Notes are read-only.");
  errors.mockRestore();
});

test("a new provider url restarts the fold instead of appending to it", async () => {
  function Switcher() {
    const [url, setUrl] = useState("http://first.test");
    return (
      <>
        <App url={url} />
        <button data-testid="switch" onClick={() => setUrl("http://second.test")} />
      </>
    );
  }
  mounted = await mount(<Switcher />);
  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("notes")).toBe("a");

  await press("switch");
  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-9", text: "x" }));
  await settle();

  expect(text("notes")).toBe("x");
});

test("useStore outside its provider says so", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(
    mount(
      <StelisProvider url="http://stelis.test">
        <Notes />
      </StelisProvider>,
    ),
  ).rejects.toThrow(/inside its StoreProvider/);
  errors.mockRestore();
});

test("refuses a UI command without a handler", () => {
  expect(() =>
    createStore({ commands, handlers: [selectNote], events: StoreEvent, initial, reduce }),
  ).toThrow('UI command "ClearSelection" has no handler.');
});

test("binds each command as a function of its payload, or of nothing", () => {
  type Bound = ReturnType<typeof useStore>;
  expectTypeOf<Bound["AddNote"]>().toEqualTypeOf<(payload: { text: string }) => void>();
  expectTypeOf<Bound["ClearSelection"]>().toEqualTypeOf<() => void>();
  expectTypeOf<Bound["state"]>().toEqualTypeOf<State>();
});
