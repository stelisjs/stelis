// `stelisjs/testing`: envelopes for a test to fold. A projection is a pure
// function of the log, so testing one is a matter of handing it events; these are
// the fields the server would have stamped, which a projection rarely reads.

import type { Pending } from "../event-store/command.js";
import { DEFAULT_STREAM, type Envelope } from "../event-store/event.js";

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
 * const done = log(TaskSucceeded.create({ taskId, data }), { correlationId: tick.correlationId });
 * ```
 *
 * Positions, ids and timestamps count from the call that made the log, so a test
 * folds the same events every run. Each event opens a story of its own, since an
 * append with no correlation id gets its own id as one, and `overrides` is what
 * joins one to an existing story, or sets the stream or task a fold reads.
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
