export const MACHINE_PATH = "/api/machine";
export const MACHINE_PING = "ping";
export const MACHINE_PONG = "pong";
export const MACHINE_PING_MS = 15_000;

export interface MachineHello {
  machineId: string;
  machine: string;
  groups: string[];
}

export type MachineMessage =
  | ({ type: "hello" } & MachineHello)
  | { type: "subscribe"; channel: string }
  | { type: "unsubscribe"; channel: string }
  | { type: "publish"; channel: string; message: unknown };

export type ApiMessage =
  | { type: "welcome"; machines: MachineHello[] }
  | { type: "appended" }
  | { type: "signal"; channel: string; message: unknown };
