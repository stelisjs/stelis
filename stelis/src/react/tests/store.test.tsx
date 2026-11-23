// @vitest-environment happy-dom

import { act, Component, useState, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
} from "vite-plus/test";
import { z } from "zod";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import {
  command,
  query,
  uiCommand,
} from "../../core/eventsourcing/definitions/command.js";
import { event, uiEvent } from "../../core/eventsourcing/definitions/event.js";
import { eventUnion } from "../../core/eventsourcing/definitions/event-union.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import type { StoreClient } from "../../core/eventsourcing/ports/store-client.js";
import { defineUiHandler } from "../../core/eventsourcing/definitions/ui-handler.js";
import { pageBridge } from "../../shared/page-bridge.js";
import { StelisProvider } from "../provider.js";
import { createStore, useShallow, type CommandStatus } from "../store.js";

const AddNote = command("AddNote", z.object({ text: z.string() }));
const SelectNote = uiCommand("SelectNote", z.object({ noteId: z.string() }));
const ClearSelection = uiCommand("ClearSelection", z.object({}));
const commands = { AddNote, SelectNote, ClearSelection };

const NoteAdded = event(
  "NoteAdded",
  z.object({ noteId: z.string(), text: z.string() }),
);
const NoteSelected = uiEvent("NoteSelected", z.object({ noteId: z.string() }));
const SelectionCleared = uiEvent("SelectionCleared", z.object({}));
const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ reason: z.string() }),
);

const NoteEvent = eventUnion(NoteAdded);
const StoreEvent = eventUnion(
  NoteEvent,
  NoteSelected,
  SelectionCleared,
  CommandFailed,
);

interface State {
  notes: string[];
  selected?: string;
  error?: string;
  failures: string[];
}

const initial: State = { notes: [], failures: [] };

function reduce(state: State, e: z.infer<typeof StoreEvent>): State {
  switch (e.type) {
    case "NoteAdded":
      return { ...state, notes: [...state.notes, e.payload.text] };
    case "NoteSelected":
      return { ...state, selected: e.payload.noteId };
    case "SelectionCleared":
      return { ...state, selected: undefined };
    case "CommandFailed":
      return {
        ...state,
        error: e.payload.reason,
        failures: [...state.failures, e.payload.reason],
      };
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

const { StoreProvider, useStore, useCommands, open } = createStore({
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
      <button
        data-testid="select"
        onClick={() => SelectNote({ noteId: "n-1" })}
      />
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
  return (
    mounted?.container.querySelector(`[data-testid="${testid}"]`)
      ?.textContent ?? ""
  );
}

function press(testid: string): Promise<void> {
  return click(
    mounted?.container.querySelector(`[data-testid="${testid}"]`) ?? null,
  );
}

function live(): MockWebSocket {
  const source = MockWebSocket.last;
  source.caughtUp();
  return source;
}

function serverAcknowledges(handled = true) {
  const sent: { url: string; body: unknown }[] = [];
  globalThis.fetch = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return Response.json({
        command: sentCommand(`cmd-${sent.length}`),
        handled,
      });
    },
  ) as typeof fetch;
  return sent;
}

function sentCommand(id: string): Partial<Envelope> {
  return { ...envelope(0, "AddNote", { text: "x" }), id, kind: "command" };
}

function causedBy(
  commandId: string,
  position: number,
  type: string,
  payload: unknown = {},
): Partial<Envelope> {
  return { ...envelope(position, type, payload), causationId: commandId };
}

function ended(
  commandId: string,
  position: number,
  type: string,
  payload: object = {},
) {
  return causedBy(commandId, position, type, {
    commandId,
    command: "AddNote",
    ...payload,
  });
}

let renders: string[] = [];

function Status() {
  const notes = useStore((state) => state.notes.join(","));
  const failures = useStore((state) => state.failures.join(";"));
  const { AddNote } = useCommands();
  renders.push(`${notes}|${AddNote.status}`);
  return (
    <>
      <p data-testid="notes">{notes}</p>
      <p data-testid="failures">{failures}</p>
      <p data-testid="status">
        {AddNote.status},{AddNote.isSending ? "sending" : "-"},
        {AddNote.isInFlight ? "flying" : "landed"},
        {AddNote.isIdle ? "idle" : "-"}
      </p>
      <button data-testid="add" onClick={() => AddNote({ text: "x" })} />
    </>
  );
}

function StatusApp() {
  return (
    <StelisProvider url="http://stelis.test">
      <StoreProvider>
        <Status />
      </StoreProvider>
    </StelisProvider>
  );
}

beforeEach(() => {
  MockWebSocket.install();
  renders = [];
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  globalThis.fetch = realFetch;
});

test("folds the server's events of the union's types through the reducer", async () => {
  mounted = await mount(<App />);
  live().deliver(
    envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }),
    envelope(2, "SomethingElse"),
    envelope(3, "NoteAdded", { noteId: "n-2", text: "b" }),
  );
  await settle();

  expect(text("notes")).toBe("a,b");
});

test("shows the history only once the stream has caught up, folded in one pass", async () => {
  mounted = await mount(<StatusApp />);
  const source = MockWebSocket.last;
  source.deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  source.deliver(envelope(2, "NoteAdded", { noteId: "n-2", text: "b" }));
  await settle();

  expect(text("notes")).toBe("");

  source.caughtUp();
  await settle();

  expect(text("notes")).toBe("a,b");
  expect(renders.map((render) => render.split("|")[0])).toEqual(["", "a,b"]);
});

test("folds a command of the union's types as the log records it, and streams commands", async () => {
  const kinds: string[] = [];
  const asked = createStore({
    commands: { AddNote },
    handlers: [],
    events: eventUnion(AddNote, NoteAdded),
    initial: [] as string[],
    reduce: (list, e, envelope) => [...list, `${envelope?.kind}:${e.type}`],
  });
  function Asked() {
    kinds.push(asked.useStore().join(","));
    return null;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <asked.StoreProvider>
        <Asked />
      </asked.StoreProvider>
    </StelisProvider>,
  );
  live().deliver(
    { ...envelope(1, "AddNote", { text: "a" }), kind: "command" },
    envelope(2, "NoteAdded", { noteId: "n-1", text: "a" }),
  );
  await settle();

  expect(kinds.at(-1)).toBe("command:AddNote,event:NoteAdded");
  expect(MockWebSocket.last.url).toContain("kinds=event&kinds=command");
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
    return (
      <button
        data-testid="select"
        onClick={() => SelectNote({ noteId: "n-1" })}
      />
    );
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <logged.StoreProvider>
        <Select />
      </logged.StoreProvider>
    </StelisProvider>,
  );
  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  await press("select");
  await settle();

  expect(envelopes).toEqual(["e-1", undefined]);
});

test("a UI command runs in the page and never reaches the server", async () => {
  const sent = serverAcknowledges();
  mounted = await mount(<App />);

  await press("select");
  await settle();
  expect(text("selected")).toBe("n-1");

  await press("clear");
  await settle();
  expect(text("selected")).toBe("none");
  expect(sent).toEqual([]);
});

test("a server command is posted without waiting, and its rejection in the log becomes the failed event", async () => {
  const sent = serverAcknowledges();
  mounted = await mount(<App />);

  await press("add");
  await settle();
  expect(sent).toEqual([
    {
      url: "http://stelis.test/api/commands",
      body: { type: "AddNote", payload: { text: "x" }, origin: "ui" },
    },
  ]);
  expect(text("error")).toBe("");

  live().deliver(
    ended("cmd-1", 1, "stelis.CommandRejected", {
      reason: "Notes are read-only.",
    }),
  );
  await settle();
  expect(text("error")).toBe("Notes are read-only.");
});

test("a server command is sending, then acknowledged, then succeeded once its end is folded", async () => {
  let answer!: () => void;
  globalThis.fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answer = () =>
          resolve(
            Response.json({ command: sentCommand("cmd-1"), handled: true }),
          );
      }),
  ) as typeof fetch;
  mounted = await mount(<StatusApp />);
  expect(text("status")).toBe("idle,-,landed,idle");

  await press("add");
  await settle();
  expect(text("status")).toBe("sending,sending,flying,-");

  await act(async () => answer());
  await settle();
  expect(text("status")).toBe("acknowledged,-,flying,-");

  live().deliver(
    causedBy("cmd-1", 1, "NoteAdded", { noteId: "n-1", text: "x" }),
  );
  await settle();
  expect(text("notes")).toBe("x");
  expect(text("status")).toBe("acknowledged,-,flying,-");

  live().deliver(ended("cmd-1", 2, "stelis.CommandHandled"));
  await settle();
  expect(text("status")).toBe("succeeded,-,landed,idle");
});

test("a command never shows succeeded before the state it produced", async () => {
  serverAcknowledges();
  mounted = await mount(<StatusApp />);

  await press("add");
  await settle();
  live().deliver(
    causedBy("cmd-1", 1, "NoteAdded", { noteId: "n-1", text: "x" }),
    ended("cmd-1", 2, "stelis.CommandHandled"),
  );
  await settle();

  expect(text("status")).toBe("succeeded,-,landed,idle");
  expect(renders).not.toContain("|succeeded");
});

test("an end that arrives before the receipt still ends the command", async () => {
  let answer!: () => void;
  globalThis.fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answer = () =>
          resolve(
            Response.json({ command: sentCommand("cmd-1"), handled: true }),
          );
      }),
  ) as typeof fetch;
  mounted = await mount(<StatusApp />);

  await press("add");
  await settle();
  live().deliver(ended("cmd-1", 1, "stelis.CommandHandled"));
  await settle();
  expect(text("status")).toBe("sending,sending,flying,-");

  await act(async () => answer());
  await settle();
  expect(text("status")).toBe("succeeded,-,landed,idle");
});

test("each way a command fails ends it as failed, and all but a cancellation say why once", async () => {
  serverAcknowledges();
  mounted = await mount(<StatusApp />);
  const failsWith = async (...entries: Partial<Envelope>[]) => {
    await press("add");
    await settle();
    live().deliver(...entries);
    await settle();
    expect(text("status")).toBe("failed,-,landed,idle");
  };

  await failsWith(
    ended("cmd-1", 1, "stelis.CommandRejected", { reason: "Read-only." }),
  );
  await failsWith(
    ended("cmd-2", 2, "stelis.CommandFailed", { reason: "No disk." }),
    ended("cmd-2", 3, "stelis.CommandRejected", { reason: "No disk." }),
  );
  await failsWith(
    ended("cmd-3", 4, "stelis.CommandFailed", { reason: "Index gone." }),
  );
  await failsWith(
    ended("cmd-4", 5, "stelis.CommandFailed", {
      reason: "Restarted.",
      cancelled: true,
    }),
  );

  expect(text("failures")).toBe("Read-only.;No disk.;Index gone.");
});

test("a command stays in flight for as long as its handler runs", async () => {
  serverAcknowledges();
  mounted = await mount(<StatusApp />);

  await press("add");
  await settle();
  vi.useFakeTimers();
  try {
    await act(() => vi.advanceTimersByTimeAsync(30_000));
  } finally {
    vi.useRealTimers();
  }
  expect(text("status")).toBe("acknowledged,-,flying,-");

  live().deliver(ended("cmd-1", 1, "stelis.CommandHandled"));
  await settle();
  expect(text("status")).toBe("succeeded,-,landed,idle");
});

test("a command nothing handles stays acknowledged", async () => {
  serverAcknowledges(false);
  mounted = await mount(<StatusApp />);

  await press("add");
  await settle();

  expect(text("status")).toBe("acknowledged,-,flying,-");
});

test("the status is the latest send's, and the command is in flight while any send is", async () => {
  serverAcknowledges();
  mounted = await mount(<StatusApp />);

  await press("add");
  await press("add");
  await settle();
  live().deliver(ended("cmd-2", 1, "stelis.CommandHandled"));
  await settle();
  expect(text("status")).toBe("succeeded,-,flying,-");

  live().deliver(
    ended("cmd-1", 2, "stelis.CommandRejected", { reason: "Late." }),
  );
  await settle();
  expect(text("status")).toBe("succeeded,-,landed,idle");
  expect(text("failures")).toBe("Late.");
});

test("a reload starts every command at idle", async () => {
  serverAcknowledges();
  mounted = await mount(<StatusApp />);
  await press("add");
  await settle();
  live().deliver(ended("cmd-1", 1, "stelis.CommandHandled"));
  await settle();
  expect(text("status")).toBe("succeeded,-,landed,idle");

  await mounted.unmount();
  mounted = await mount(<StatusApp />);
  live().deliver(ended("cmd-1", 1, "stelis.CommandHandled"));
  await settle();

  expect(text("status")).toBe("idle,-,landed,idle");
});

test("another component's send of the same command never shows, nor re-renders it", async () => {
  serverAcknowledges();
  let others = 0;
  function Other() {
    others++;
    const { AddNote } = useCommands();
    return <p data-testid="other">{AddNote.status}</p>;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <StoreProvider>
        <Status />
        <Other />
      </StoreProvider>
    </StelisProvider>,
  );
  const before = others;

  await press("add");
  await settle();
  live().deliver(ended("cmd-1", 1, "stelis.CommandHandled"));
  await settle();

  expect(text("status")).toBe("succeeded,-,landed,idle");
  expect(text("other")).toBe("idle");
  expect(others).toBe(before);
});

test("a UI command is sending while its handler runs, and a command it awaits resolves from the log", async () => {
  const AddAndSelect = uiCommand(
    "AddAndSelect",
    z.object({ text: z.string() }),
  );
  const outcomes: unknown[] = [];
  const addAndSelect = defineUiHandler({
    trigger: AddAndSelect,
    handler: async ({ payload }, { emit, sendCommand }) => {
      const outcome = await sendCommand(AddNote.create(payload));
      outcomes.push(outcome);
      if (outcome.status === "done") {
        await emit(NoteSelected.create({ noteId: "n-1" }));
      }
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
  function Adding() {
    const state = store.useStore();
    const { AddAndSelect } = store.useCommands();
    return (
      <>
        <p data-testid="selected">{state.selected ?? "none"}</p>
        <p data-testid="failures">{state.failures.join(";")}</p>
        <p data-testid="status">{AddAndSelect.status}</p>
        <button
          data-testid="add-select"
          onClick={() => AddAndSelect({ text: "y" })}
        />
      </>
    );
  }
  serverAcknowledges();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <store.StoreProvider>
        <Adding />
      </store.StoreProvider>
    </StelisProvider>,
  );

  await press("add-select");
  await settle();
  expect(text("status")).toBe("sending");

  live().deliver(
    causedBy("cmd-1", 1, "NoteAdded", { noteId: "n-1", text: "y" }),
    ended("cmd-1", 2, "stelis.CommandHandled", { result: { noteId: "n-1" } }),
  );
  await settle();
  expect(text("status")).toBe("succeeded");
  expect(text("selected")).toBe("n-1");
  expect(outcomes[0]).toMatchObject({
    status: "done",
    result: { noteId: "n-1" },
    caused: [{ type: "NoteAdded" }],
  });

  await press("add-select");
  await settle();
  live().deliver(
    causedBy("cmd-2", 3, "NoteAdded", { noteId: "n-2", text: "y" }),
    ended("cmd-2", 4, "stelis.CommandFailed", { reason: "No disk." }),
  );
  await settle();
  expect(outcomes[1]).toMatchObject({ status: "failed", reason: "No disk." });
  expect(text("status")).toBe("succeeded");
  expect(text("failures")).toBe("");

  await press("add-select");
  await settle();
  live().deliver(
    ended("cmd-3", 5, "stelis.CommandRejected", { reason: "Read-only." }),
  );
  await settle();
  expect(outcomes[2]).toMatchObject({
    status: "rejected",
    reason: "Read-only.",
    caused: [],
  });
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
        <button
          data-testid="select"
          onClick={() => SelectNote({ noteId: "n-1" })}
        />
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
  serverAcknowledges();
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
  live().deliver(
    ended("cmd-1", 1, "stelis.CommandRejected", {
      reason: "Notes are read-only.",
    }),
  );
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
      if (e.type === "NoteAdded" && e.payload.text === "bad") {
        throw new Error("Cannot fold.");
      }
      return reduce(state, e);
    },
  });
  class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
    state: { error?: Error } = {};
    static getDerivedStateFromError(error: Error) {
      return { error };
    }
    render() {
      if (this.state.error) {
        return <p data-testid="caught">{this.state.error.message}</p>;
      }
      return this.props.children;
    }
  }
  function BrittleNotes() {
    return (
      <p data-testid="brittle">
        {brittle.useStore((state) => state.notes.join(","))}
      </p>
    );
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
  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("brittle")).toBe("a");

  live().deliver(envelope(2, "NoteAdded", { noteId: "n-2", text: "bad" }));
  await settle();
  live().deliver(envelope(3, "NoteAdded", { noteId: "n-3", text: "b" }));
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
        <button
          data-testid="switch"
          onClick={() => setUrl("http://second.test")}
        />
      </>
    );
  }
  mounted = await mount(<Switcher />);
  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("notes")).toBe("a");

  await press("switch");
  live().deliver(envelope(1, "NoteAdded", { noteId: "n-9", text: "x" }));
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
    return (
      <button
        data-testid="select"
        onClick={() => SelectNote({ noteId: "n-1" })}
      />
    );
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

  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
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
        <button
          data-testid="select"
          onClick={() => SelectNote({ noteId: "n-1" })}
        />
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

  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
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
    reduce: (state, e) =>
      new Map([...state, [e.payload.noteId, e.payload.text]]),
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

  live().deliver(envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }));
  await settle();
  expect(text("ids")).toBe("n-1");

  const renders = seen.length;
  live().deliver(envelope(2, "NoteAdded", { noteId: "n-1", text: "a" }));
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
  ).toThrow(
    'The failed event "CommandFailed" is not one of the store\'s events.',
  );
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
    createStore({
      commands,
      handlers: [selectNote],
      events: StoreEvent,
      initial,
      reduce,
    }),
  ).toThrow('UI command "ClearSelection" has no handler.');
});

test("binds each command as a function of its payload, or of nothing", () => {
  type Bound = ReturnType<typeof useCommands>;
  expectTypeOf<Bound["AddNote"]>().toEqualTypeOf<
    ((payload: { text: string }) => void) & CommandStatus
  >();
  expectTypeOf<Bound["ClearSelection"]>().toEqualTypeOf<
    (() => void) & CommandStatus
  >();
  expectTypeOf<CommandStatus["status"]>().toEqualTypeOf<
    "idle" | "sending" | "acknowledged" | "succeeded" | "failed"
  >();
  const useWhole = () => useStore();
  expectTypeOf(useWhole).returns.toEqualTypeOf<State>();
  const useNotes = () => useStore((state) => state.notes);
  expectTypeOf(useNotes).returns.toEqualTypeOf<string[]>();
});

test("the page bridge dispatches a store's commands and reads its state", async () => {
  const sent = serverAcknowledges();
  mounted = await mount(<App />);
  const [store] = pageBridge().stores;
  expect(store?.commands).toEqual(["AddNote", "SelectNote", "ClearSelection"]);

  await act(() => store!.dispatch("SelectNote", { noteId: "n-1" }));
  expect(store!.state()).toMatchObject({ selected: "n-1" });

  expect(await store!.dispatch("AddNote", { text: "x" })).toEqual({
    commandId: "cmd-1",
    handled: true,
  });
  expect(sent).toHaveLength(1);
  expect(() => store!.dispatch("Nope", {})).toThrow(
    'The store has no command "Nope".',
  );

  live().deliver(envelope(7, "NoteAdded", { noteId: "n-1", text: "a" }));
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
  const RefreshNotes = uiCommand(
    "RefreshNotes",
    z.object({ containing: z.string() }),
  );
  const NotesRead = uiEvent(
    "NotesRead",
    z.object({ notes: z.array(z.string()) }),
  );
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
  expectTypeOf<
    keyof ReturnType<typeof store.useCommands>
  >().toEqualTypeOf<"RefreshNotes">();
  const asked: string[] = [];
  globalThis.fetch = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${String(input)}`);
      return asked.length === 1
        ? Response.json({ notes: ["buy clay"] })
        : Response.json(
            {
              error: {
                code: "query_rejected",
                message: "The notes are offline.",
              },
            },
            { status: 422 },
          );
    },
  ) as typeof fetch;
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

  expect(
    await act(() => bridge!.dispatch("RefreshNotes", { containing: "kiln" })),
  ).toEqual({
    outcome: { status: "rejected", reason: "The notes are offline." },
  });
  expect(bridge!.state()).toMatchObject({
    notes: ["buy clay"],
    error: "The notes are offline.",
  });
});

type Listener = Parameters<StoreClient["subscribe"]>[0];

function streamed() {
  let listener: Listener = () => {};
  const client: StoreClient = {
    send: () => Promise.reject(new Error("nothing is sent here")),
    query: () => Promise.reject(new Error("nothing is asked here")),
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
  };
  return {
    client,
    push: (snapshot: Parameters<Listener>[0]) => listener(snapshot),
  };
}

test("breaks on a server event that fails its schema, naming its type and position", () => {
  const { client, push } = streamed();
  const store = open(client);
  push({
    events: [
      envelope(1, "NoteAdded", { noteId: "n-1", text: "a" }) as Envelope,
      envelope(2, "NoteAdded", { noteId: "n-2" }) as Envelope,
    ],
    catchingUp: false,
  });

  expect(() => store.state()).toThrow(
    /^Cannot fold the "NoteAdded" event at position 2: /,
  );
  store.close();
});

describe("a store that starts from a snapshot", () => {
  const snapshotted = createStore({
    commands,
    handlers: [selectNote, clearSelection],
    events: StoreEvent,
    initial,
    reduce,
    snapshot: "notes",
  });

  const added = (position: number, text: string) =>
    envelope(position, "NoteAdded", {
      noteId: `n-${position}`,
      text,
    }) as Envelope;
  const start = { position: 7, states: { notes: { notes: ["a", "b"] } } };

  test("starts from the named state at its position and folds the entries after it", () => {
    const { client, push } = streamed();
    const store = snapshotted.open(client);
    push({ events: [], catchingUp: true, start });
    push({ events: [added(8, "c")], catchingUp: false, start });

    expect(store.state()).toEqual({ notes: ["a", "b", "c"], failures: [] });
    expect(store.position()).toBe(8);
    store.close();
  });

  test("keeps a UI event emitted before the stream is live", async () => {
    const { client, push } = streamed();
    const store = snapshotted.open(client);
    await store.dispatch("SelectNote", { noteId: "n-1" });
    push({ events: [], catchingUp: false, start });

    expect(store.state()).toEqual({
      notes: ["a", "b"],
      selected: "n-1",
      failures: [],
    });
    expect(store.position()).toBe(7);
    store.close();
  });

  test("breaks when the snapshot has no state by its name", () => {
    const { client, push } = streamed();
    const store = snapshotted.open(client);
    push({ events: [], catchingUp: false, start: { position: 7, states: {} } });

    expect(() => store.state()).toThrow(
      `The UI's "snapshots" in the config has no "notes".`,
    );
    store.close();
  });

  test("folds from its initial state when the stream began without a snapshot", () => {
    const { client, push } = streamed();
    const store = snapshotted.open(client);
    push({ events: [added(1, "a")], catchingUp: false });

    expect(store.state()).toEqual({ notes: ["a"], failures: [] });
    store.close();
  });
});
