import { commandEvents } from "../../system/events/stelis-events.js";
import type {
  CommandDef,
  QueryDef,
  UiCommandDef,
} from "../definitions/command.js";
import type { Envelope, EventDef, UiEventDef } from "../definitions/event.js";

export type UserRoleEntry =
  | EventDef
  | UiEventDef
  | CommandDef
  | UiCommandDef
  | QueryDef;

/** The Events and Commands each user role may read, and the Commands and Queries it may send and ask. */
export type UserRoles = Record<string, readonly UserRoleEntry[]>;

export interface Access {
  /** Absent for full access. */
  role?: string;
  allows(name: string): boolean;
  reads(entry: Envelope): boolean;
}

export const FULL_ACCESS: Access = { allows: () => true, reads: () => true };

const COMMAND_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(commandEvents).map((def) => def.name),
);

export function roleAccess(
  role: string,
  entries: readonly UserRoleEntry[],
): Access {
  const names = new Set(entries.map((def) => def.name));
  const allows = (name: string) => names.has(name);
  return {
    role,
    allows,
    reads: (entry) =>
      allows(entry.type) ||
      (COMMAND_EVENT_TYPES.has(entry.type) &&
        allows((entry.payload as { command: string }).command)),
  };
}
