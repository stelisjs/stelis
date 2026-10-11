import type { SessionHealth } from "../runs/terminal.js";
import type { SessionTerminals } from "./server.js";

export function combineTerminals(hosts: readonly SessionTerminals[]): SessionTerminals {
  const owner = (name: string): SessionTerminals | undefined =>
    hosts.find((host) => host.has(name));
  const required = (name: string): SessionTerminals => {
    const host = owner(name);
    if (host === undefined) throw new Error(`No terminal for run "${name}".`);
    return host;
  };

  return {
    has: (name) => owner(name) !== undefined,
    snapshot: (): SessionHealth[] => hosts.flatMap((host) => host.snapshot()),
    onChange: (listener) => {
      const unsubscribes = hosts.map((host) => host.onChange(listener));
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
    scrollback: (name) => required(name).scrollback(name),
    subscribe: (name, listener) => required(name).subscribe(name, listener),
    input: (name, data) => required(name).input(name, data),
    resize: (name, cols, rows) => required(name).resize(name, cols, rows),
  };
}
