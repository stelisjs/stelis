import type { z } from "zod";
import {
  type CommandOutcome,
  type CommandRecord,
  isUiCommandDef,
  type PendingCommand,
  type PendingQuery,
  type UiCommandDef,
} from "./command.js";
import type { Envelope } from "./event.js";

export interface PendingUiEvent<
  Payload = unknown,
  Name extends string = string,
> {
  type: Name;
  payload: Payload;
}

export type UiEmit = (event: PendingUiEvent) => Promise<void>;

export interface UiSendCommand {
  (command: PendingCommand, options: { await: false }): Promise<Envelope>;
  (
    command: PendingCommand,
    options?: { await?: true },
  ): Promise<CommandOutcome>;
}

/** Asks the server a query; a refusal or a throw in its handler rejects with the reason. */
export type UiQuery = <Result>(
  query: PendingQuery<unknown, Result>,
) => Promise<Result>;

export interface UiHandlerContext {
  emit: UiEmit;
  sendCommand: UiSendCommand;
  query: UiQuery;
}

export interface UiHandlerSpec<Trigger extends UiCommandDef> {
  trigger: Trigger;
  handler: (
    command: PendingCommand<z.infer<Trigger["schema"]>, Trigger["name"]>,
    ctx: UiHandlerContext,
  ) => Promise<void>;
}

export interface UiHandlerDef {
  readonly trigger: UiCommandDef;
  readonly handler: (
    command: PendingCommand,
    ctx: UiHandlerContext,
  ) => Promise<void>;
}

/**
 * The page-side counterpart of `defineHandler`: one UI command, one handler
 * that emits UI events into the page's reducer, sends commands to the server
 * or asks it queries. A throw answers the dispatcher with a rejection, as it does on the
 * server.
 */
export function defineUiHandler<Trigger extends UiCommandDef>(
  spec: UiHandlerSpec<Trigger>,
): UiHandlerDef {
  return {
    trigger: spec.trigger,
    handler: spec.handler as UiHandlerDef["handler"],
  };
}

export interface UiHandlers {
  /** Runs the handler for a UI command. Resolves `false` for a server command. */
  dispatch(command: PendingCommand, ctx: UiHandlerContext): Promise<boolean>;
}

/**
 * Given the project's `commands` record as well, every `uiCommand()` in it
 * must have a handler, so a command that would otherwise reach a server that
 * never registered it fails here instead.
 */
export function uiHandlers(
  defs: readonly UiHandlerDef[],
  commands?: CommandRecord,
): UiHandlers {
  const byName = new Map<string, UiHandlerDef>();
  for (const def of defs) {
    const { name } = def.trigger;
    if (byName.has(name)) {
      throw new Error(`UI command "${name}" has two handlers.`);
    }
    byName.set(name, def);
  }
  for (const def of Object.values(commands ?? {})) {
    if (isUiCommandDef(def) && !byName.has(def.name)) {
      throw new Error(`UI command "${def.name}" has no handler.`);
    }
  }
  return {
    async dispatch(command, ctx) {
      const def = byName.get(command.type);
      if (!def) {
        return false;
      }
      await def.handler(command, ctx);
      return true;
    },
  };
}
