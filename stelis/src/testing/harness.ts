import type { z } from "zod";
import type { StelisConfig } from "../core/config/services/config.js";
import type {
  CommandDef,
  CommandResult,
  EntryDef,
  PendingCommand,
  QueryDef,
  QueryResult,
  UiCommandDef,
} from "../core/eventsourcing/definitions/command.js";
import type {
  Envelope,
  EventDef,
  PendingEvent,
} from "../core/eventsourcing/definitions/event.js";
import {
  typeNames,
  type Projection,
} from "../core/eventsourcing/definitions/projection.js";
import {
  commandEnd,
  type CommandEnd,
} from "../core/system/projections/command-end.js";
import { CommandHandled } from "../core/system/events/stelis-events.js";
import type {
  OpenStore,
  StoreClient,
} from "../core/eventsourcing/ports/store-client.js";
import type { PageDispatch, PageOutcome } from "../shared/page-bridge.js";
import { reason as reasonOf } from "../shared/reason.js";
import { chatNavigation } from "../core/system/ui/chat-navigation.js";
import { uiStore } from "../core/eventsourcing/services/ui-store.js";
import {
  assertMatches,
  matches,
  MatchError,
  type DeepPartial,
} from "./match.js";
import { testApp, type TestApp, type TestAppOptions } from "./test-app.js";

/** The test runner's hooks, as `vitest` exports them. */
export interface TestHooks {
  beforeEach(hook: () => Promise<void>): void;
  afterEach(hook: () => Promise<void>): void;
}

type Payload<Def extends { schema: z.ZodType }> = z.input<Def["schema"]>;

export interface Driver {
  dispatch(type: string, payload: unknown): Promise<PageDispatch>;
  dispatches?(type: string): boolean;
  settled(): Promise<void>;
  played(command: PendingCommand, index: number): Promise<void>;
  uiState(): Promise<unknown>;
}

type AnyProjection = Pick<Projection<unknown>, "types" | "initial"> & {
  reduce: (state: never, event: Envelope) => unknown;
};

/**
 * A test as data, which {@link play} runs through the page:
 *
 * ```ts
 * export default {
 *   description: "completes and archives a todo",
 *   given: [TodoAdded.create({ todoId, text: "Buy milk" })],
 *   when: [CompleteTodo.create({ todoId }), ArchiveTodo.create({ todoId })],
 *   expectProjection: [todoList, [{ todoId, completed: true, archived: true }]],
 * } satisfies Scenario;
 * ```
 */
export interface Scenario<UiState = unknown> {
  description: string;
  /** Events in the log before the first command, which no process manager reacts to. */
  given?: PendingEvent[];
  /** Commands the page dispatches, in order, server and UI commands alike. */
  when: PendingCommand[];
  /** The reason the last `when` command is rejected with. */
  rejected?: string | RegExp;
  /** The reason the last `when` command fails with after its first append. */
  failed?: string | RegExp;
  expectProjection?: [projection: AnyProjection, expected: unknown];
  expectUiState?: DeepPartial<UiState>;
}

/** A store as `createStore` returns it. */
export interface UiStore {
  open(client: StoreClient): OpenStore;
}

export interface AppOptions {
  /**
   * The UI store that `dispatch`, `play` and `expectUiState` go through. It
   * runs in this process on the test app's log, with no page and no React.
   * `stelis.ShowChat` and `stelis.CloseChat` go to the `Chat` widget's store
   * beside it.
   */
  store?: UiStore;
}

let configured: StelisConfig | undefined;
let current: TestApp | undefined;
let driver: Driver | undefined;
let closeStore: (() => void) | undefined;
let options: TestAppOptions = {};
let cursor = 0;

/**
 * Runs each test against a fresh {@link testApp} of `config`, so a test file
 * reads as the commands it dispatches and what they leave behind:
 *
 * ```ts
 * // tests/setup.ts, listed in vitest's `setupFiles`
 * setupApp(config, { beforeEach, afterEach });
 *
 * // tests/todos.test.ts
 * given(todoList, [archived]);
 * await dispatch(AddTodo, { text: "Buy milk" });
 * expectProjection(todoList, [archived, { text: "Buy milk" }]);
 * ```
 *
 * With `{ store }`, UI commands and scenarios run too, through the store:
 *
 * ```ts
 * setupApp(config, { beforeEach, afterEach }, { store });
 * await dispatch(StartEditing, { todoId });
 * await expectUiState<State>({ editing: todoId });
 * ```
 */
export function setupApp(
  config: StelisConfig,
  hooks: TestHooks,
  options: AppOptions = {},
): void {
  configure(config);
  hooks.beforeEach(async () => {
    await start();
    if (options.store !== undefined) {
      openStore(options.store);
    }
  });
  hooks.afterEach(reset);
}

export function configure(config: StelisConfig): void {
  configured = config;
}

export function drive(through: Driver): void {
  app();
  driver = through;
}

/** Boots the app a test runs against; {@link setupApp} calls this before each test. */
export async function start(): Promise<void> {
  if (configured === undefined) {
    throw new Error(
      "Call setupApp(config, { beforeEach, afterEach }) in a setup file first.",
    );
  }
  await reset();
  options = {};
  current = await testApp(configured, options);
  cursor = 0;
}

/** Stops the app a test ran against; {@link setupApp} calls this after each test. */
export async function reset(): Promise<void> {
  const stopping = current;
  current = undefined;
  driver = undefined;
  closeStore?.();
  closeStore = undefined;
  await stopping?.stop();
}

/** The app the current test runs against, for what the functions here do not cover. */
export function app(): TestApp {
  if (current === undefined) {
    throw new Error("No app is running: is setupApp() in a setup file?");
  }
  return current;
}

/**
 * What each handler step does from now on: a script resolves a plain step with
 * the `exitCode` and `output` it returns, and a step with `result` with the data.
 * A throw stands for a cancelled step.
 */
export function steps(script: NonNullable<TestAppOptions["steps"]>): void {
  app();
  options.steps = script;
}

/** Fake bots by bot id, playing the sessions started from now on. */
export function bots(fakes: NonNullable<TestAppOptions["bots"]>): void {
  app();
  options.bots = { ...options.bots, ...fakes };
}

/** Starts every read of `projection` from `state`; see {@link TestApp.seed}. */
export function given<State>(
  projection: Projection<State>,
  state: NoInfer<State>,
): void {
  if (driver !== undefined) {
    throw new Error(
      "given() seeds a server read only; the UI store folds the log, so emit().",
    );
  }
  app().seed(projection, state);
}

type Dispatchable = CommandDef | UiCommandDef | QueryDef;

type Answer<Def> = Def extends QueryDef
  ? QueryResult<Def>
  : Def extends CommandDef
    ? CommandResult<Def>
    : Record<string, never>;

interface Outcome {
  status:
    | CommandEnd["status"]
    | PageOutcome["status"]
    | "unhandled"
    | "in flight";
  result?: Record<string, unknown>;
  reason?: string;
}

/**
 * Dispatches the command, waits until its handler returns or can
 * go no further (see {@link TestApp.idle}) and the log has gone quiet, and reads how the
 * command ended from the log. A command that is rejected or fails throws its
 * reason, one a handler took returns its result, and one still in flight returns.
 * With a UI store, from {@link setupApp}'s `store` or from `setupPage`, the
 * store dispatches it, UI commands included, as a click on it would; without
 * one, it goes straight to the app. A
 * query always goes straight to the app and returns its answer. A `runId`
 * sends the command for that run, as `POST /api/runs/:runId/commands/:type`
 * does.
 */
export async function dispatch<Def extends Dispatchable>(
  def: Def,
  payload: Payload<Def>,
  options: { runId?: string } = {},
): Promise<Answer<Def>> {
  const outcome = await send(def, payload, options);
  expectDone(def.name, outcome);
  return (outcome.result ?? {}) as never;
}

/**
 * Runs the scenario through the UI store: appends its `given` events as
 * history, has the store dispatch each `when` command, or the app take one no
 * store sends, and waits for it as
 * {@link dispatch} does, then checks the projection and the UI state it names. Every command must be done
 * or still in flight, except a last one that `rejected` names the reason for.
 */
export async function play(scenario: Scenario): Promise<void> {
  const running = app();
  if (driver === undefined) {
    throw new Error(
      "play() needs a UI store: pass { store } to setupApp(), or use setupPage().",
    );
  }
  await running.remember(scenario.given ?? []);
  await settle(running);
  for (const [index, command] of scenario.when.entries()) {
    cursor = running.log.length;
    const dispatched: PageDispatch =
      driver.dispatches?.(command.type) === false
        ? await running
            .append(command)
            .then(({ command: { id }, handled }) => ({
              commandId: id,
              handled,
            }))
        : await driver.dispatch(command.type, command.payload);
    const outcome = await outcomeOf(running, dispatched);
    const last = index === scenario.when.length - 1;
    if (last && scenario.rejected !== undefined) {
      expectEnded(command.type, "rejected", outcome, scenario.rejected);
    } else if (last && scenario.failed !== undefined) {
      expectEnded(command.type, "failed", outcome, scenario.failed);
    } else {
      expectDone(command.type, outcome);
    }
    await driver.played(command, index);
  }
  if (scenario.expectProjection !== undefined) {
    const [projection, expected] = scenario.expectProjection;
    assertMatches(
      "The projection",
      state(projection as Projection<unknown>),
      expected,
    );
  }
  if (scenario.expectUiState !== undefined) {
    assertMatches(
      "The UI state",
      await driver.uiState(),
      scenario.expectUiState,
    );
  }
}

/** Appends the event and waits for everything it sets off to settle. */
export async function emit<Def extends EventDef>(
  def: Def,
  payload: Payload<Def>,
): Promise<void> {
  const running = app();
  cursor = running.log.length;
  await running.emit(def.create(payload));
  await settle(running);
}

/** Ends the turn of a session's run as Claude's Stop hook does, and waits for it to settle. */
export async function endTurn(runId: string, message?: string): Promise<void> {
  const running = app();
  cursor = running.log.length;
  await running.endTurn(runId, message);
  await settle(running);
}

/** Dispatches the command and checks that its handler rejects it, with `reason` if given. */
export async function expectRejected<Def extends Dispatchable>(
  def: Def,
  payload: Payload<Def>,
  reason?: string | RegExp,
): Promise<void> {
  await expectOutcome("rejected", def, payload, reason);
}

/** Dispatches the command and checks that it fails after its first append, with `reason` if given. */
export async function expectFailed<Def extends CommandDef>(
  def: Def,
  payload: Payload<Def>,
  reason?: string | RegExp,
): Promise<void> {
  await expectOutcome("failed", def, payload, reason);
}

/** The projection reduced over the log as it stands. */
export function state<State>(projection: Projection<State>): State {
  return app().state(projection);
}

/** The state of the UI store that `dispatch` goes through, as its components see it. */
export async function uiState<State>(): Promise<State> {
  if (driver === undefined) {
    throw new Error(
      "No UI store is open: pass { store } to setupApp(), or use setupPage().",
    );
  }
  return (await driver.uiState()) as State;
}

/** Checks the UI store's state against what `expected` names; see {@link matches}. */
export async function expectUiState<State>(
  expected: DeepPartial<State>,
): Promise<void> {
  assertMatches("The UI state", await uiState<State>(), expected);
}

/** Checks the projection against what `expected` names; see {@link matches}. */
export function expectProjection<State>(
  projection: Projection<State>,
  expected: NoInfer<DeepPartial<State>>,
): void {
  assertMatches("The projection", state(projection), expected);
}

/** Checks that some event of this type in the log has what `payload` names. */
export function expectEvent<Def extends EventDef>(
  def: Def,
  payload: DeepPartial<z.infer<Def["schema"]>>,
): void {
  const payloads = app()
    .log.filter((entry) => def.is(entry))
    .map((entry) => entry.payload);
  if (payloads.some((actual) => matches(actual, payload))) {
    return;
  }
  throw new MatchError(`No ${def.name} event`, payloads, payload);
}

/** Checks every event of this type in the log, in order, against what `payloads` name. */
export function expectEvents<Def extends EventDef>(
  def: Def,
  payloads: DeepPartial<z.infer<Def["schema"]>>[],
): void {
  const actual = app()
    .log.filter((entry) => def.is(entry))
    .map((entry) => entry.payload);
  assertMatches(`The ${def.name} events`, actual, payloads);
}

/** Every event and command appended since the last dispatch or emit, the command included. */
export function appended(): Envelope[] {
  return app().log.slice(cursor);
}

/**
 * Checks the types {@link appended} since the last dispatch or emit, in order,
 * leaving out the `stelis.CommandHandled` that ends each command a handler takes.
 */
export function expectTypes(...types: (EntryDef | string)[]): void {
  assertMatches(
    "What the last dispatch appended",
    appended()
      .filter((entry) => !CommandHandled.is(entry))
      .map((entry) => entry.type),
    typeNames(types),
  );
}

async function send<Def extends Dispatchable>(
  def: Def,
  payload: Payload<Def>,
  { runId }: { runId?: string } = {},
): Promise<Outcome> {
  const running = app();
  cursor = running.log.length;
  if (def.kind === "query") {
    try {
      return {
        status: "done",
        result: await running.query(def.create(payload)),
      };
    } catch (err) {
      return { status: "rejected", reason: reasonOf(err) };
    }
  }
  if (driver === undefined && def.kind === "uiCommand") {
    throw new Error(
      `${def.name} is a UI command: pass { store } to setupApp(), or use setupPage().`,
    );
  }
  if (driver !== undefined && runId !== undefined) {
    throw new Error(
      `${def.name} names a run: the UI store dispatches no command for a run.`,
    );
  }
  let dispatched: PageDispatch;
  if (
    driver === undefined ||
    (def.kind !== "uiCommand" && driver.dispatches?.(def.name) === false)
  ) {
    const { command, handled } = await running.append(def.create(payload), {
      runId,
    });
    dispatched = { commandId: command.id, handled };
  } else {
    dispatched = await driver.dispatch(def.name, payload);
  }
  return await outcomeOf(running, dispatched);
}

async function outcomeOf(
  running: TestApp,
  dispatched: PageDispatch,
): Promise<Outcome> {
  if ("commandId" in dispatched) {
    await running.idle(dispatched.commandId);
  }
  await settle(running);
  if ("outcome" in dispatched) {
    return dispatched.outcome;
  }
  if (!dispatched.handled) {
    return { status: "unhandled" };
  }
  for (const entry of running.log) {
    const ending = commandEnd(entry);
    if (ending?.commandId === dispatched.commandId) {
      return ending.end;
    }
  }
  return { status: "in flight" };
}

function openStore(store: UiStore): void {
  const running = app();
  const listeners = new Set<
    (snapshot: { events: readonly Envelope[] }) => void
  >();
  const snapshot = () => ({ events: [...running.log] });
  const unsubscribe = running.subscribe(() => {
    for (const listener of listeners) {
      listener(snapshot());
    }
  });
  const client: StoreClient = {
    send: (command) => running.append(command),
    query: (query) => running.query(query),
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
  };
  const opened = store.open(client);
  const stores = [opened, uiStore(chatNavigation).open(client)];
  closeStore = () => {
    for (const each of stores) {
      each.close();
    }
    unsubscribe();
  };
  drive({
    dispatch(type, payload) {
      const owner =
        stores.find((each) => each.commands.includes(type)) ?? opened;
      return owner.dispatch(type, payload);
    },
    dispatches: (type) => stores.some((each) => each.commands.includes(type)),
    async settled() {},
    async played() {},
    async uiState() {
      return opened.state();
    },
  });
}

async function settle(running: TestApp): Promise<void> {
  await running.settled();
  await driver?.settled();
}

async function expectOutcome<Def extends Dispatchable>(
  status: "rejected" | "failed",
  def: Def,
  payload: Payload<Def>,
  reason: string | RegExp | undefined,
): Promise<void> {
  expectEnded(def.name, status, await send(def, payload), reason);
}

function expectDone(name: string, outcome: Outcome): void {
  if (outcome.status === "done" || outcome.status === "in flight") {
    return;
  }
  const why = outcome.reason === undefined ? "" : `: ${outcome.reason}`;
  throw new Error(`${name} was ${describe(outcome.status)}${why}`);
}

function expectEnded(
  name: string,
  status: "rejected" | "failed",
  outcome: Outcome,
  reason: string | RegExp | undefined,
): void {
  if (outcome.status !== status) {
    const why = outcome.reason === undefined ? "" : `: ${outcome.reason}`;
    throw new Error(
      `Expected ${name} to be ${status}, but it was ${describe(outcome.status)}${why}`,
    );
  }
  const why = outcome.reason ?? "";
  const expected =
    typeof reason === "string" ? why === reason : reason?.test(why);
  if (expected === false) {
    throw new Error(
      `${name} was ${status} with "${why}", not ${String(reason)}`,
    );
  }
}

function describe(status: Outcome["status"]): string {
  if (status === "unhandled") {
    return "left pending, as nothing handles it";
  }
  if (status === "in flight") {
    return "still in flight";
  }
  return status;
}
