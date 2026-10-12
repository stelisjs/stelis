import type { Envelope } from "../events/event.js";
import {
  TriggerAdded,
  TriggerChanged,
  TriggerRemoved,
  type SavedTrigger,
} from "../system/stelis-events.js";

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
