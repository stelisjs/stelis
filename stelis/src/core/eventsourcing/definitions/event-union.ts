import { z } from "zod";
import type { CommandDef } from "./command.js";
import type { EventDef, UiEventDef } from "./event.js";

type UnionDef = EventDef | UiEventDef | CommandDef;

type Composed = z.core.$ZodTypeDiscriminable<"type"> & EventUnion;

type Member = UnionDef | Composed;

type EventUnionMember<Def> = Def extends Composed
  ? Def
  : Def extends {
        readonly name: infer Name extends string;
        readonly schema: infer Schema extends z.ZodType;
      }
    ? z.ZodObject<{ type: z.ZodLiteral<Name>; payload: Schema }>
    : never;

export interface EventUnion<Event = unknown> {
  readonly events: readonly UnionDef[];
  parse(value: unknown): Event;
  safeParse(
    value: unknown,
  ): { success: true; data: Event } | { success: false; error: Error };
}

function isEventUnion(member: Member): member is Composed {
  return "events" in member;
}

/**
 * The discriminated union of the members' `{ type, payload }` shapes. A member
 * may itself be an `eventUnion`, which contributes every event it was built from.
 * A command member is read from the log like an event, so a reducer can fold
 * the command next to what its handler appended.
 */
export function eventUnion<const Defs extends readonly [Member, ...Member[]]>(
  ...defs: Defs
) {
  const members = defs.map((def) =>
    isEventUnion(def)
      ? def
      : z.object({ type: z.literal(def.name), payload: def.schema }),
  ) as unknown as { [K in keyof Defs]: EventUnionMember<Defs[K]> };
  const events = defs.flatMap((def) =>
    isEventUnion(def) ? def.events : [def],
  );
  return Object.assign(z.discriminatedUnion("type", members), { events });
}
