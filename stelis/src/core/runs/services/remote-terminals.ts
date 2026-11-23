import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Signals } from "../ports/signals.js";
import type { Timers } from "../ports/timers.js";
import { MemoryTimers } from "./memory-timers.js";
import type {
  SessionHealth,
  SessionTerminals,
  TerminalHost,
} from "./terminals.js";
import { reason } from "../../../shared/reason.js";

export const TERMINAL_IN = "stelis_terminal_in";
export const TERMINAL_OUT = "stelis_terminal_out";

const ATTACH_TTL_MS = 60_000;
const ATTACH_REPEAT_MS = 20_000;

const TerminalIn = z.union([
  z.object({ runId: z.string(), attach: z.string() }),
  z.object({ runId: z.string(), detach: z.string() }),
  z.object({ runId: z.string(), input: z.string() }),
  z.object({ runId: z.string(), cols: z.number(), rows: z.number() }),
]);

const TerminalOut = z.object({
  runId: z.string(),
  to: z.string().optional(),
  chunk: z.string().optional(),
  replayed: z.literal(true).optional(),
});

type TerminalOut = z.infer<typeof TerminalOut>;

export interface PublishTerminalsOptions {
  attachTtlMs?: number;
  warn?: (message: string) => void;
}

interface Watched {
  attaches: Map<string, number>;
  unsubscribe(): void;
}

export function publishTerminals(
  signals: Signals,
  local: TerminalHost,
  options: PublishTerminalsOptions = {},
): () => void {
  const ttl = options.attachTtlMs ?? ATTACH_TTL_MS;
  const warn = options.warn ?? (() => {});
  const watched = new Map<string, Watched>();
  const send = (message: TerminalOut) => {
    signals
      .publish(TERMINAL_OUT, message)
      .catch((err: unknown) =>
        warn(`Sending terminal output failed: ${reason(err)}`),
      );
  };
  const drop = (runId: string, attachId: string) => {
    const run = watched.get(runId);
    if (run === undefined) {
      return;
    }
    run.attaches.delete(attachId);
    if (run.attaches.size === 0) {
      run.unsubscribe();
      watched.delete(runId);
    }
  };
  const attach = (runId: string, attachId: string) => {
    let run = watched.get(runId);
    const known = run?.attaches.has(attachId) ?? false;
    if (run === undefined) {
      run = {
        attaches: new Map(),
        unsubscribe: local.subscribe(runId, (chunk) => send({ runId, chunk })),
      };
      watched.set(runId, run);
    }
    run.attaches.set(attachId, Date.now() + ttl);
    if (known) {
      return;
    }
    for (const chunk of local.scrollback(runId)) {
      send({ runId, to: attachId, chunk });
    }
    send({ runId, to: attachId, replayed: true });
  };

  const unsubscribe = signals.subscribe(TERMINAL_IN, (raw) => {
    const parsed = TerminalIn.safeParse(raw);
    if (!parsed.success || !local.has(parsed.data.runId)) {
      return;
    }
    const message = parsed.data;
    try {
      if ("attach" in message) {
        attach(message.runId, message.attach);
      } else if ("detach" in message) {
        drop(message.runId, message.detach);
      } else if ("input" in message) {
        local.input(message.runId, message.input);
      } else {
        local.resize(message.runId, message.cols, message.rows);
      }
    } catch (err) {
      warn(
        `A terminal message for run ${message.runId} failed: ${reason(err)}`,
      );
    }
  });
  const expiry = setInterval(() => {
    const now = Date.now();
    for (const [runId, run] of [...watched]) {
      for (const [attachId, expires] of [...run.attaches]) {
        if (expires <= now) {
          drop(runId, attachId);
        }
      }
    }
  }, ttl / 4);

  return () => {
    unsubscribe();
    clearInterval(expiry);
    for (const run of watched.values()) {
      run.unsubscribe();
    }
    watched.clear();
  };
}

export interface RemoteTerminalSource {
  terminals(): SessionHealth[];
  onChange(listener: () => void): () => void;
}

export interface RemoteTerminalsOptions {
  attachRepeatMs?: number;
  timers?: Timers;
  warn?: (message: string) => void;
}

export interface RemoteAttachment {
  attachId: string;
  close(): void;
}

export interface RemoteTerminals extends SessionTerminals {
  open(
    runId: string,
    listener: (chunk: string) => void,
    attachId?: string,
  ): RemoteAttachment;
  close(): void;
}

interface Attached {
  runId: string;
  listener(chunk: string): void;
  replay: boolean;
  replayed: boolean;
}

const REPEAT_KEY = "terminals:attach";

export function remoteTerminals(
  signals: Signals,
  source: RemoteTerminalSource,
  options: RemoteTerminalsOptions = {},
): RemoteTerminals {
  const warn = options.warn ?? (() => {});
  const repeatMs = options.attachRepeatMs ?? ATTACH_REPEAT_MS;
  const timers = options.timers ?? new MemoryTimers();
  const attached = new Map<string, Attached>();
  let closed = false;
  const send = (message: z.infer<typeof TerminalIn>) => {
    signals
      .publish(TERMINAL_IN, message)
      .catch((err: unknown) =>
        warn(`Sending to run ${message.runId} failed: ${reason(err)}`),
      );
  };
  const schedule = () => {
    if (attached.size === 0 || closed) {
      timers.clear(REPEAT_KEY);
    } else if (timers.at(REPEAT_KEY) === undefined) {
      timers.set(REPEAT_KEY, new Date(Date.now() + repeatMs));
    }
  };
  timers.onFire((key) => {
    if (key !== REPEAT_KEY || closed) {
      return;
    }
    for (const [attachId, { runId }] of attached) {
      send({ runId, attach: attachId });
    }
    schedule();
  });
  const unsubscribe = signals.subscribe(TERMINAL_OUT, (raw) => {
    const parsed = TerminalOut.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const { runId, to, chunk, replayed } = parsed.data;
    for (const [attachId, entry] of attached) {
      if (entry.runId !== runId) {
        continue;
      }
      if (to === undefined) {
        if (entry.replayed && chunk !== undefined) {
          entry.listener(chunk);
        }
      } else if (to === attachId) {
        if (replayed) {
          entry.replayed = true;
        } else if (entry.replay && chunk !== undefined) {
          entry.listener(chunk);
        }
      }
    }
  });
  const open = (
    runId: string,
    listener: (chunk: string) => void,
    replay: boolean,
    resumed?: string,
  ): RemoteAttachment => {
    const attachId = resumed ?? uuidv7();
    attached.set(attachId, {
      runId,
      listener,
      replay: replay && resumed === undefined,
      replayed: resumed !== undefined,
    });
    send({ runId, attach: attachId });
    schedule();
    return {
      attachId,
      close: () => {
        if (!attached.delete(attachId)) {
          return;
        }
        send({ runId, detach: attachId });
        schedule();
      },
    };
  };

  return {
    has: (name) =>
      source.terminals().some((terminal) => terminal.runId === name),
    snapshot: () => source.terminals(),
    onChange: (listener) => source.onChange(listener),
    scrollback: () => [],
    subscribe: (name, listener) => open(name, listener, false).close,
    attach: (name, listener) => open(name, listener, true).close,
    open: (runId, listener, attachId) => open(runId, listener, true, attachId),
    input: (name, data) => send({ runId: name, input: data }),
    resize: (name, cols, rows) => send({ runId: name, cols, rows }),
    close: () => {
      closed = true;
      unsubscribe();
      attached.clear();
      timers.clear(REPEAT_KEY);
    },
  };
}
