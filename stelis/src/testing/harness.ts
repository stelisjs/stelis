import type { z } from "zod";
import type { StelisConfig } from "../core/config/config.js";
import type {
  CommandDef,
  CommandResult,
  EntryDef,
  QueryDef,
  QueryResult,
  UiCommandDef,
} from "../core/events/command.js";
import type { Envelope, EventDef } from "../core/events/event.js";
import { typeNames, type Projection } from "../core/events/projection.js";
import type { PageOutcome } from "../shared/page-bridge.js";
import { reason as reasonOf } from "../shared/reason.js";
import { assertMatches, matches, MatchError, type DeepPartial } from "./match.js";
import { testApp, type TestApp, type TestAppOptions } from "./test-app.js";

/** The test runner's hooks, as `vitest` exports them. */
export interface TestHooks {
  beforeEach(hook: () => Promise<void>): void;
  afterEach(hook: () => Promise<void>): void;
}

type Payload<Def extends { schema: z.ZodType }> = z.input<Def["schema"]>;

export interface Driver {
  dispatch(def: CommandDef | UiCommandDef, payload: unknown): Promise<PageOutcome>;
  settled(): Promise<void>;
}

let configured: StelisConfig | undefined;
let current: TestApp | undefined;
let driver: Driver | undefined;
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
 */
export function setupApp(config: StelisConfig, hooks: TestHooks): void {
  configure(config);
  hooks.beforeEach(start);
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
    throw new Error("Call setupApp(config, { beforeEach, afterEach }) in a setup file first.");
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
  await stopping?.stop();
}

/** The app the current test runs against, for what the functions here do not cover. */
export function app(): TestApp {
  if (current === undefined) throw new Error("No app is running: is setupApp() in a setup file?");
  return current;
}

/**
 * What each workflow step does from now on: a script resolves a plain step with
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
export function given<State>(projection: Projection<State>, state: NoInfer<State>): void {
  if (driver !== undefined) {
    throw new Error("given() seeds a read in this process only; a page reads the log, so emit().");
  }
  app().seed(projection, state);
}

type Dispatchable = CommandDef | UiCommandDef | QueryDef;

type Answer<Def> = Def extends QueryDef
  ? QueryResult<Def>
  : Def extends CommandDef
    ? CommandResult<Def>
    : Record<string, never>;

/**
 * Dispatches the command, waits for everything it sets off to settle and
 * returns its result. A command that is rejected or fails throws its reason.
 * Under {@link setupApp} a command goes straight to the app; under `setupPage`
 * the page dispatches it, UI commands included, as a click on it would. A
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
  if (outcome.status !== "done") {
    const why = outcome.reason === undefined ? "" : `: ${outcome.reason}`;
    throw new Error(`${def.name} was ${describe(outcome.status)}${why}`);
  }
  return (outcome.result ?? {}) as never;
}

/** Appends the event and waits for everything it sets off to settle. */
export async function emit<Def extends EventDef>(def: Def, payload: Payload<Def>): Promise<void> {
  const running = app();
  cursor = running.log.length;
  await running.emit(def.create(payload));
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
  if (payloads.some((actual) => matches(actual, payload))) return;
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

/** Checks the types {@link appended} since the last dispatch or emit, in order. */
export function expectTypes(...types: (EntryDef | string)[]): void {
  assertMatches(
    "What the last dispatch appended",
    appended().map((entry) => entry.type),
    typeNames(types),
  );
}

async function send<Def extends Dispatchable>(
  def: Def,
  payload: Payload<Def>,
  { runId }: { runId?: string } = {},
): Promise<PageOutcome> {
  const running = app();
  cursor = running.log.length;
  if (def.kind === "query") {
    try {
      return { status: "done", result: await running.query(def.create(payload)) };
    } catch (err) {
      return { status: "rejected", reason: reasonOf(err) };
    }
  }
  if (driver === undefined && def.kind === "uiCommand") {
    throw new Error(`${def.name} is a UI command: only a page dispatches it, under setupPage().`);
  }
  if (driver !== undefined && runId !== undefined) {
    throw new Error(`${def.name} names a run: a page dispatches no command for a run.`);
  }
  const outcome =
    driver === undefined
      ? await running.send(def.create(payload), { runId })
      : await driver.dispatch(def, payload);
  await settle(running);
  return outcome;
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
  const outcome = await send(def, payload);
  if (outcome.status !== status) {
    const why = outcome.reason === undefined ? "" : `: ${outcome.reason}`;
    throw new Error(
      `Expected ${def.name} to be ${status}, but it was ${describe(outcome.status)}${why}`,
    );
  }
  const why = outcome.reason ?? "";
  const expected = typeof reason === "string" ? why === reason : reason?.test(why);
  if (expected === false) {
    throw new Error(`${def.name} was ${status} with "${why}", not ${String(reason)}`);
  }
}

function describe(status: "done" | "rejected" | "failed" | "pending"): string {
  return status === "pending" ? "left pending, as nothing handles it" : status;
}
