import type { CommandOutcome, PendingCommand } from "../definitions/command.js";
import type { Envelope } from "../definitions/event.js";

export interface ScopedSend {
  (command: PendingCommand, options: { await: false }): Promise<Envelope>;
  (
    command: PendingCommand,
    options?: { await?: true },
  ): Promise<CommandOutcome>;
}

export interface AsyncContext<T> {
  run<R>(store: T, fn: () => R): R;
  getStore(): T | undefined;
}

let context: AsyncContext<ScopedSend> | undefined;

export function provideAsyncContext(
  next: AsyncContext<ScopedSend> | undefined,
): void {
  context = next;
}

export function withSender<R>(send: ScopedSend, fn: () => R): R {
  return context === undefined ? fn() : context.run(send, fn);
}

export function currentSender(command: string): ScopedSend {
  const send = context?.getStore();
  if (send === undefined) {
    throw new Error(
      `${command}.send() works only inside a command handler or process manager that stelis runs.`,
    );
  }
  return send;
}
