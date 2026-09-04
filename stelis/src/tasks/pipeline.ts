// `definePipeline`: a plain xstate machine plus the trigger that spawns an
// instance of it. The `setup` wrapper here is what gives a named action its
// `tasks` and `emit`, so an action can dispatch and announce without assembling
// lineage by hand.

import { setup as xstateSetup } from "xstate";
import type {
  ActionArgs,
  AnyActorRef,
  AnyEventObject,
  AnyStateMachine,
  DelayConfig,
  EventObject,
  GuardPredicate,
  InputFrom,
  MachineContext,
  MetaObject,
  NonReducibleUnknown,
  ParameterizedObject,
  SetupReturn,
  SetupTypes,
  UnknownActorLogic,
  Values,
} from "xstate";
import type { z } from "zod";
import type { Envelope, PendingEvent } from "../event-store/event.js";
import type { TriggerDef } from "../event-store/command.js";
import type { BoundTasks } from "./runtime.js";
import type { TaskDef } from "./task.js";

// Appends an event carrying the pipeline instance's lineage, the same scope the
// injected `tasks` dispatch with. The write path for the events a pipeline
// announces itself.
export type PipelineEmit = (pending: PendingEvent) => Promise<Envelope>;

// What Stelis adds to xstate's action arguments, for named actions only.
export interface PipelineActionInjection<Tasks extends Record<string, TaskDef>> {
  tasks: BoundTasks<Tasks>;
  emit: PipelineEmit;
}

// Rebuilt from xstate's own (unexported) setup internals so the wrapped `setup`
// below types `guards` and `delays` exactly as xstate does.
type ToParameterizedObject<
  TMap extends Record<string, ParameterizedObject["params"] | undefined>,
> = Values<{
  [K in keyof TMap as K & string]: { type: K & string; params: TMap[K] };
}>;

/**
 * xstate's `setup`, except each action in the `actions` block also receives
 * `tasks` and `emit` beside `{ context, event }`. Everything else is xstate's
 * unchanged: `types`, `actors`, `guards`, `delays`, and the returned
 * unchanged.
 */
export type PipelineSetup<Tasks extends Record<string, TaskDef>> = <
  TContext extends MachineContext,
  TEvent extends AnyEventObject,
  TActors extends Record<string, UnknownActorLogic> = {},
  TChildrenMap extends Record<string, string> = {},
  TActions extends Record<string, ParameterizedObject["params"] | undefined> = {},
  TGuards extends Record<string, ParameterizedObject["params"] | undefined> = {},
  TDelay extends string = never,
  TTag extends string = string,
  TInput = NonReducibleUnknown,
  TOutput extends NonReducibleUnknown = NonReducibleUnknown,
  TEmitted extends EventObject = EventObject,
  TMeta extends MetaObject = MetaObject,
>(
  config: {
    schemas?: unknown;
    types?: SetupTypes<
      TContext,
      TEvent,
      TChildrenMap,
      TTag,
      TInput,
      TOutput,
      TEmitted,
      TMeta
    >;
    actors?: {
      [K in keyof TActors | Values<TChildrenMap>]: K extends keyof TActors
        ? TActors[K]
        : never;
    };
    actions?: {
      [K in keyof TActions]: (
        args: ActionArgs<TContext, TEvent, TEvent> & PipelineActionInjection<Tasks>,
        params: TActions[K],
      ) => void;
    };
    guards?: {
      [K in keyof TGuards]: GuardPredicate<
        TContext,
        TEvent,
        TGuards[K],
        ToParameterizedObject<TGuards>
      >;
    };
    delays?: {
      [K in TDelay]: DelayConfig<
        TContext,
        TEvent,
        ToParameterizedObject<TActions>["params"],
        TEvent
      >;
    };
  },
) => SetupReturn<
  TContext,
  TEvent,
  TActors,
  TChildrenMap,
  TActions,
  TGuards,
  TDelay,
  TTag,
  TInput,
  TOutput,
  TEmitted,
  TMeta
>;

export interface PipelineSpec<
  Trigger extends TriggerDef,
  Tasks extends Record<string, TaskDef>,
  Machine extends AnyStateMachine,
> {
  name: string;
  // The event or command whose arrival spawns an instance.
  trigger: Trigger;
  // Maps the trigger event to the machine's input.
  input: (event: Envelope<z.infer<Trigger["schema"]>>) => InputFrom<Machine>;
  machine: (setup: PipelineSetup<Tasks>) => Machine;
}

// A defined pipeline: its trigger, its input mapping, and the built machine the
// router spawns an actor from per trigger event.
export interface PipelineDef {
  readonly name: string;
  readonly trigger: TriggerDef;
  readonly input: (event: Envelope) => unknown;
  readonly machine: AnyStateMachine;
}

// The origin stamped on everything a pipeline instance dispatches or emits.
export function pipelineOrigin(name: string): string {
  return `pipeline:${name}`;
}

const PIPELINE_ORIGIN_PREFIX = "pipeline:";

// The pipeline an event came from, when its origin says so. The only place a
// dead instance's name survives in the log.
export function pipelineNameFromOrigin(origin: string): string | undefined {
  return origin.startsWith(PIPELINE_ORIGIN_PREFIX)
    ? origin.slice(PIPELINE_ORIGIN_PREFIX.length)
    : undefined;
}

/**
 * What a spawned actor's named actions resolve at invocation time: the scope-bound
 * injection, plus where an action that rejects asynchronously reports. Registered
 * by the router; not part of the public API.
 */
export interface ActionBinding {
  tasks: BoundTasks<Record<string, TaskDef>>;
  emit: PipelineEmit;
  onError: (error: unknown) => void;
}

// Called once per action invocation, so the binding it returns carries the
// causation of the event currently being delivered.
export type ActionBinder = () => ActionBinding;

const binders = new WeakMap<AnyActorRef, ActionBinder>();

// Attaches the injection an actor's named actions read. Must be called before the
// actor starts, since a state's entry actions run on `start()`.
export function bindActorActions(actor: AnyActorRef, binder: ActionBinder): void {
  binders.set(actor, binder);
}

type NamedAction = (args: Record<string, unknown>, params: unknown) => unknown;

// Wraps each named action so it receives the executing actor's `tasks`/`emit`.
// The injection is a plain argument, so a dispatch deferred inside the action
// (a `setTimeout`, a `.then()`) still stamps the right lineage.
function injectActions(actions: Record<string, NamedAction>): Record<string, NamedAction> {
  const injected: Record<string, NamedAction> = {};
  for (const [name, action] of Object.entries(actions)) {
    // xstate recognises its own action creators (`assign`, `raise`, …) by
    // properties on the function, so those pass through unwrapped, and need no
    // injection, being pure state updates.
    if ("resolve" in action) {
      injected[name] = action;
      continue;
    }
    injected[name] = (args, params) => {
      const binding = binders.get(args["self"] as AnyActorRef)!();
      const result = action(
        { ...args, tasks: binding.tasks, emit: binding.emit },
        params,
      );
      // A dispatch the author did not await rejects on its own; contain it here
      // rather than leaving it to crash the process.
      void Promise.resolve(result).catch(binding.onError);
      return result;
    };
  }
  return injected;
}

const wrappedSetup = ((config: { actions?: Record<string, NamedAction> }) => {
  const { actions, ...rest } = config;
  return xstateSetup({
    ...rest,
    ...(actions === undefined ? {} : { actions: injectActions(actions) }),
  } as Parameters<typeof xstateSetup>[0]);
}) as PipelineSetup<Record<string, TaskDef>>;

/**
 * Defines a pipeline: an xstate machine plus the trigger that spawns an instance
 * of it and the mapping from that trigger event to the machine's input. The
 * `machine` builder is handed a wrapped {@link PipelineSetup}, so its named
 * actions receive `tasks` and `emit` alongside xstate's arguments; inline actions
 * written in `createMachine` states get xstate's arguments only.
 */
export function definePipeline<
  Tasks extends Record<string, TaskDef> = Record<string, TaskDef>,
  Trigger extends TriggerDef = TriggerDef,
  Machine extends AnyStateMachine = AnyStateMachine,
>(spec: PipelineSpec<Trigger, Tasks, Machine>): PipelineDef {
  return {
    name: spec.name,
    trigger: spec.trigger,
    input: spec.input as (event: Envelope) => unknown,
    machine: spec.machine(wrappedSetup as PipelineSetup<Tasks>),
  };
}
