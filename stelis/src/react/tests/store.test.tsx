// @vitest-environment happy-dom

import { act, Component, useState, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { command, query, uiCommand } from "../../core/events/command.js";
import { event, uiEvent } from "../../core/events/event.js";
import { eventUnion } from "../../core/events/event-union.js";
import type { Envelope } from "../../core/events/event.js";
import { defineUiHandler } from "../../core/events/ui-handler.js";
import { pageBridge } from "../../shared/page-bridge.js";
import { StelisProvider } from "../provider.js";
import { createStore, useShallow } from "../store.js";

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

const { StoreProvider, useStore, useCommands } = createStore({
  commands,
  handlers: [selectNote, clearSelection],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});

function Notes() {
  const state = useStore();
  const { AddNote, SelectNote, ClearSelection } = useCommands();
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

test("a server event reaches the reducer with its envelope, a UI event without one", async () => {
  const envelopes: (string | undefined)[] = [];
  const logged = createStore({
    commands,
    handlers: [selectNote, clearSelection],
    events: StoreEvent,
    initial,
    reduce: (state: State, e: z.infer<typeof StoreEvent>, from?: Envelope) => {
      envelopes.push(from?.id);
      return reduce(state, e);
    },
  });
  function Select() {
    const { SelectNote } = logged.useCommands();
    return <button data-testid="select" onClick={() => SelectNote({ noteId: "n-1" })} />;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <logged.StoreProvider>
        <Select />
      </logged.StoreProvider>
    </StelisProvider>,
  );
  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  await press("select");
  await settle();

  expect(envelopes).toEqual(["e-1", undefined]);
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

test("a command is in flight for its caller from the call until its caused events are folded", async () => {
  const AddAndSelect = uiCommand("AddAndSelect", z.object({ text: z.string() }));
  const addAndSelect = defineUiHandler({
    trigger: AddAndSelect,
    handler: async ({ payload }, { emit, send }) => {
      await send(AddNote.create(payload), { await: true });
      await emit(NoteSelected.create({ noteId: "n-1" }));
    },
  });
  const store = createStore({
    commands: { ...commands, AddAndSelect },
    handlers: [selectNote, clearSelection, addAndSelect],
    events: StoreEvent,
    initial,
    reduce,
    failed: CommandFailed,
  });
  let renders = 0;
  function Sending() {
    renders++;
    const state = store.useStore();
    const { AddNote, AddAndSelect } = store.useCommands();
    return (
      <>
        <p data-testid="notes">{state.notes.join(",")}</p>
        <p data-testid="selected">{state.selected ?? "none"}</p>
        <p data-testid="error">{state.error ?? ""}</p>
        <p data-testid="status">
          {AddNote.isInFlight ? "flying" : "idle"},{AddAndSelect.isIdle ? "idle" : "flying"}
        </p>
        <button data-testid="add" onClick={() => AddNote({ text: "x" })} />
        <button data-testid="add-select" onClick={() => AddAndSelect({ text: "y" })} />
      </>
    );
  }
  let others = 0;
  function Other() {
    others++;
    const { AddNote } = store.useCommands();
    // oxlint-disable-next-line stelis/one-command-per-component
    return <p data-testid="other">{AddNote.isInFlight ? "flying" : "idle"}</p>;
  }
  let answers: { status: "done" | "rejected"; caused: Partial<Envelope>[]; reason?: string }[] = [];
  globalThis.fetch = vi.fn(async () => {
    const { status, caused, reason } = answers.shift()!;
    const command = { ...envelope(1, "AddNote", { text: "x" }), kind: "command" };
    return Response.json({ command, status, caused, reason });
  }) as typeof fetch;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <store.StoreProvider>
        <Sending />
        <Other />
      </store.StoreProvider>
    </StelisProvider>,
  );
  expect(text("status")).toBe("idle,idle");
  const otherRenders = others;

  answers = [{ status: "done", caused: [envelope(2, "NoteAdded", { noteId: "n-1", text: "x" })] }];
  await press("add");
  await settle();
  expect(text("status")).toBe("flying,idle");
  expect(text("other")).toBe("idle");
  expect(others).toBe(otherRenders);

  MockEventSource.last.deliver(envelope(2, "NoteAdded", { noteId: "n-1", text: "x" }));
  await settle();
  expect(text("notes")).toBe("x");
  expect(text("status")).toBe("idle,idle");

  answers = [{ status: "done", caused: [envelope(3, "NoteAdded", { noteId: "n-2", text: "y" })] }];
  await press("add-select");
  await settle();
  expect(text("status")).toBe("idle,flying");
  expect(text("selected")).toBe("n-1");

  MockEventSource.last.deliver(envelope(3, "NoteAdded", { noteId: "n-2", text: "y" }));
  await settle();
  expect(text("notes")).toBe("x,y");
  expect(text("status")).toBe("idle,idle");

  answers = [{ status: "rejected", caused: [], reason: "Notes are read-only." }];
  await press("add");
  await settle();
  expect(text("status")).toBe("idle,idle");
  expect(text("error")).toBe("Notes are read-only.");

  const before = renders;
  MockEventSource.last.deliver(envelope(4, "NoteAdded", { noteId: "n-3", text: "z" }));
  await settle();
  expect(renders).toBe(before + 1);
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
    const state = store.useStore();
    const { SelectNote } = store.useCommands();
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
    const { AddNote } = store.useCommands();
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

test("a reducer's throw reaches the error boundary and leaves other stores folding", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const brittle = createStore({
    commands,
    handlers: [selectNote, clearSelection],
    events: StoreEvent,
    initial,
    reduce: (state: State, e: z.infer<typeof StoreEvent>) => {
      if (e.type === "NoteAdded" && e.payload.text === "bad") throw new Error("Cannot fold.");
      return reduce(state, e);
    },
  });
  class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
    state: { error?: Error } = {};
    static getDerivedStateFromError(error: Error) {
      return { error };
    }
    render() {
      if (this.state.error) return <p data-testid="caught">{this.state.error.message}</p>;
      return this.props.children;
    }
  }
  function BrittleNotes() {
    return <p data-testid="brittle">{brittle.useStore((state) => state.notes.join(","))}</p>;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Boundary>
        <brittle.StoreProvider>
          <BrittleNotes />
        </brittle.StoreProvider>
      </Boundary>
      <StoreProvider>
        <Notes />
      </StoreProvider>
    </StelisProvider>,
  );
  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("brittle")).toBe("a");

  MockEventSource.last.deliver(envelope(2, "NoteAdded", { noteId: "n-2", text: "bad" }));
  await settle();
  MockEventSource.last.deliver(envelope(3, "NoteAdded", { noteId: "n-3", text: "b" }));
  await settle();

  expect(text("caught")).toBe("Cannot fold.");
  expect(text("notes")).toBe("a,bad,b");
  errors.mockRestore();
});

test("renders the initial state on the server", () => {
  function Count() {
    return <p>{useStore((state) => state.notes.length)}</p>;
  }
  const html = renderToString(
    <StelisProvider url="http://stelis.test">
      <StoreProvider>
        <Count />
      </StoreProvider>
    </StelisProvider>,
  );

  expect(html).toBe("<p>0</p>");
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

test("a selection re-renders on its own changes, commands when one takes off or lands", async () => {
  const renders = { selected: 0, commands: 0 };
  function Selected() {
    renders.selected++;
    const selected = useStore((state) => state.selected);
    return <p data-testid="selected">{selected ?? "none"}</p>;
  }
  function Commands() {
    renders.commands++;
    const { SelectNote } = useCommands();
    return <button data-testid="select" onClick={() => SelectNote({ noteId: "n-1" })} />;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <StoreProvider>
        <Selected />
        <Commands />
      </StoreProvider>
    </StelisProvider>,
  );
  const before = { ...renders };

  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(renders).toEqual(before);

  await press("select");
  await settle();
  expect(text("selected")).toBe("n-1");
  expect(renders.selected).toBeGreaterThan(before.selected);
  expect(renders.commands).toBe(before.commands + 2);
});

test("useShallow keeps an object selection while its values are unchanged", async () => {
  let renders = 0;
  function Picker() {
    renders++;
    const { selected, error } = useStore(
      useShallow((state) => ({ selected: state.selected, error: state.error })),
    );
    const { SelectNote } = useCommands();
    return (
      <>
        <p data-testid="selected">{selected ?? "none"}</p>
        <p data-testid="error">{error ?? ""}</p>
        <button data-testid="select" onClick={() => SelectNote({ noteId: "n-1" })} />
      </>
    );
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <StoreProvider>
        <Picker />
      </StoreProvider>
    </StelisProvider>,
  );
  const before = renders;

  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(renders).toBe(before);

  await press("select");
  await settle();
  expect(text("selected")).toBe("n-1");
  expect(renders).toBeGreaterThan(before);
});

test("useShallow compares Map entries, not own keys", async () => {
  const seen: Map<string, string>[] = [];
  const byId = createStore({
    commands,
    handlers: [selectNote, clearSelection],
    events: NoteEvent,
    initial: new Map<string, string>(),
    reduce: (state, e) => new Map([...state, [e.payload.noteId, e.payload.text]]),
  });
  function Ids() {
    const notes = byId.useStore(useShallow((state) => state));
    seen.push(notes);
    return <p data-testid="ids">{[...notes.keys()].join(",")}</p>;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <byId.StoreProvider>
        <Ids />
      </byId.StoreProvider>
    </StelisProvider>,
  );

  MockEventSource.last.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("ids")).toBe("n-1");

  const renders = seen.length;
  MockEventSource.last.deliver(envelope(2, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(seen.length).toBe(renders);
});

test("refuses a failed event outside the store's events", () => {
  expect(() =>
    createStore({
      commands,
      handlers: [selectNote, clearSelection],
      events: NoteEvent,
      initial,
      reduce,
      failed: CommandFailed,
    }),
  ).toThrow('The failed event "CommandFailed" is not one of the store\'s events.');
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
  type Bound = ReturnType<typeof useCommands>;
  expectTypeOf<Bound["AddNote"]>().toEqualTypeOf<
    ((payload: { text: string }) => void) & {
      readonly isInFlight: boolean;
      readonly isIdle: boolean;
    }
  >();
  expectTypeOf<Bound["ClearSelection"]>().toEqualTypeOf<
    (() => void) & { readonly isInFlight: boolean; readonly isIdle: boolean }
  >();
  const useWhole = () => useStore();
  expectTypeOf(useWhole).returns.toEqualTypeOf<State>();
  const useNotes = () => useStore((state) => state.notes);
  expectTypeOf(useNotes).returns.toEqualTypeOf<string[]>();
});

test("the page bridge dispatches a store's commands and reads its state", async () => {
  const sent = serverAnswers("done");
  mounted = await mount(<App />);
  const [store] = pageBridge().stores;
  expect(store?.commands).toEqual(["AddNote", "SelectNote", "ClearSelection"]);

  await act(() => store!.dispatch("SelectNote", { noteId: "n-1" }));
  expect(store!.state()).toMatchObject({ selected: "n-1" });

  expect(await store!.dispatch("AddNote", { text: "x" })).toEqual({ status: "done" });
  expect(sent).toHaveLength(1);
  expect(() => store!.dispatch("Nope", {})).toThrow('The store has no command "Nope".');

  MockEventSource.last.deliver(envelope(7, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(store!.position()).toBe(7);

  await mounted.unmount();
  mounted = undefined;
  expect(pageBridge().stores).toHaveLength(0);
});

test("a UI handler asks a query over GET and folds the answer as a UI event", async () => {
  const ReadNotes = query("ReadNotes", z.object({ containing: z.string() }), {
    result: z.object({ notes: z.array(z.string()) }),
  });
  const RefreshNotes = uiCommand("RefreshNotes", z.object({ containing: z.string() }));
  const NotesRead = uiEvent("NotesRead", z.object({ notes: z.array(z.string()) }));
  const Events = eventUnion(NotesRead, CommandFailed);
  const store = createStore({
    commands: { ReadNotes, RefreshNotes },
    handlers: [
      defineUiHandler({
        trigger: RefreshNotes,
        handler: async ({ payload }, { emit, query }) => {
          await emit(NotesRead.create(await query(ReadNotes.create(payload))));
        },
      }),
    ],
    events: Events,
    initial: { notes: [] as string[], error: undefined as string | undefined },
    reduce: (state, e) =>
      e.type === "NotesRead"
        ? { ...state, notes: e.payload.notes }
        : { ...state, error: e.payload.reason },
    failed: CommandFailed,
  });
  expectTypeOf<keyof ReturnType<typeof store.useCommands>>().toEqualTypeOf<"RefreshNotes">();
  const asked: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${String(input)}`);
    return asked.length === 1
      ? Response.json({ notes: ["buy clay"] })
      : Response.json(
          { error: { code: "query_rejected", message: "The notes are offline." } },
          { status: 422 },
        );
  }) as typeof fetch;
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <store.StoreProvider />
    </StelisProvider>,
  );
  const [bridge] = pageBridge().stores;
  expect(bridge?.commands).toEqual(["RefreshNotes"]);

  await act(() => bridge!.dispatch("RefreshNotes", { containing: "clay" }));
  expect(asked).toEqual([
    `GET http://stelis.test/api/queries/ReadNotes?input=${encodeURIComponent('{"containing":"clay"}')}`,
  ]);
  expect(bridge!.state()).toMatchObject({ notes: ["buy clay"] });

  expect(await act(() => bridge!.dispatch("RefreshNotes", { containing: "kiln" }))).toEqual({
    status: "rejected",
    reason: "The notes are offline.",
  });
  expect(bridge!.state()).toMatchObject({ notes: ["buy clay"], error: "The notes are offline." });
});
