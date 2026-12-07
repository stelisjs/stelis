import type { Pending } from "../core/eventsourcing/definitions/command.js";
import {
  DEFAULT_STREAM,
  type Envelope,
} from "../core/eventsourcing/definitions/event.js";
import {
  getStateFrom,
  typeNames,
  type GetState,
} from "../core/eventsourcing/definitions/projection.js";

export {
  FakeProcess,
  FakeProcessHost,
  type FakeProcessScript,
} from "./fake-process-host.js";
export { MemoryAttachmentStore } from "./memory-attachment-store.js";
export { MemoryStore } from "./memory-store.js";
export {
  app,
  appended,
  bots,
  dispatch,
  emit,
  endTurn,
  expectEvent,
  expectEvents,
  expectFailed,
  expectProjection,
  expectRejected,
  expectTypes,
  expectUiState,
  given,
  play,
  reset,
  start,
  state,
  steps,
  setupApp,
  uiState,
  type AppOptions,
  type Scenario,
  type TestHooks,
  type UiStore,
} from "./harness.js";
export {
  assertMatches,
  matches,
  MatchError,
  type DeepPartial,
} from "./match.js";
export { page, setupPage, type PageHooks, type PageOptions } from "./page.js";
export {
  testApp,
  type FakeBot,
  type ServedApp,
  type FakeBotSession,
  type TestApp,
  type TestAppOptions,
  type TestStep,
} from "./test-app.js";

export type TestLog = <Payload>(
  pending: Pending<Payload>,
  overrides?: Partial<Envelope<Payload>>,
) => Envelope<Payload>;

/**
 * A log to build envelopes from, each one position later than the last:
 *
 * ```ts
 * const log = testLog();
 * const tick = log(Tick.create({ n: 1 }));
 * const done = log(RunSucceeded.create({ runId, data }), { correlationId: tick.correlationId });
 * ```
 *
 * Positions, ids and timestamps count from the call that made the log, so a test
 * reads the same events every run. Each event opens a story of its own, since an
 * append with no correlation id gets its own id as one, and `overrides` is what
 * joins one to an existing story, or sets the stream or run a read uses.
 */
export function testLog(): TestLog {
  let position = 0;
  return (pending, overrides = {}) => {
    position += 1;
    const id = `e-${position}`;
    return {
      id,
      kind: pending.kind ?? "event",
      type: pending.type,
      payload: pending.payload,
      correlationId: id,
      origin: "test",
      timestamp: new Date(position * 1000),
      position,
      streamId: DEFAULT_STREAM,
      ...overrides,
    };
  };
}

/**
 * A `getState` over `events` as they stand at each call, filtered the way the log
 * filters a read, so a test can push to the array and read again.
 */
export function testGetState(events: readonly Envelope[]): GetState {
  return getStateFrom(async (reducer, initial, options) => {
    const types = typeNames(options.types);
    const kinds = options.kinds ?? ["event"];
    return events
      .filter((event) => kinds.includes(event.kind))
      .filter((event) => !types || types.includes(event.type))
      .filter(
        (event) =>
          options.streamId === undefined || event.streamId === options.streamId,
      )
      .filter(
        (event) => !options.until || event.position <= options.until.position,
      )
      .reduce(reducer, initial);
  });
}
