// One `SessionTerminals` over several hosts. `orchid start` runs task sessions
// and cron scripts as separate hosts, and the terminal endpoint addresses them
// all by task id — which host owns an id is nobody's business but this file's.

import type { SessionHealth } from "../sessions/session-host.js";
import type { SessionTerminals } from "./server.js";

export function combineTerminals(
  hosts: readonly SessionTerminals[],
): SessionTerminals {
  const owner = (name: string): SessionTerminals | undefined =>
    hosts.find((host) => host.has(name));
  const required = (name: string): SessionTerminals => {
    const host = owner(name);
    if (host === undefined) throw new Error(`No terminal for task "${name}".`);
    return host;
  };

  return {
    has: (name) => owner(name) !== undefined,
    snapshot: (): SessionHealth[] => hosts.flatMap((host) => host.snapshot()),
    scrollback: (name) => required(name).scrollback(name),
    subscribe: (name, listener) => required(name).subscribe(name, listener),
    input: (name, data) => required(name).input(name, data),
    resize: (name, cols, rows) => required(name).resize(name, cols, rows),
  };
}
