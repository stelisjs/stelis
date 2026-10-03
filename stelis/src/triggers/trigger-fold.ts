import type { Envelope } from "../event-store/event.js";
import {
  TriggerAdded,
  TriggerChanged,
  TriggerRemoved,
  type SavedTrigger,
} from "../stelisEvents.js";

/**
 * Applies one `triggers` stream entry to `triggers` and answers the stream
 * version it leaves, or `undefined` when the entry is no trigger event.
 */
export function foldTrigger(
  triggers: Map<string, SavedTrigger>,
  event: Envelope,
  version: number,
): number | undefined {
  if (TriggerAdded.is(event) || TriggerChanged.is(event)) {
    const { id, on, dispatch } = event.payload;
    triggers.set(id, { id, on, dispatch });
  } else if (TriggerRemoved.is(event)) {
    triggers.delete(event.payload.id);
  } else {
    return undefined;
  }
  return event.version ?? version + 1;
}
