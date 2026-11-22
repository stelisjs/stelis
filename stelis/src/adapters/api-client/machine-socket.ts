import { WebSocket } from "ws";
import type {
  AnnouncedMachine,
  MachineLink,
} from "../../core/runs/ports/machine-link.js";
import {
  MACHINE_PING,
  MACHINE_PING_MS,
  MACHINE_PONG,
  type ApiMessage,
  type MachineMessage,
} from "../../shared/machine-socket.js";
import { reason } from "../../shared/reason.js";
import { ApiClientError, type ApiConnection } from "./client.js";

const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 5_000;
const CLOSE_WAIT_MS = 1_000;

export interface MachineSocketOptions {
  pingMs?: number;
  warn?: (message: string) => void;
}

interface Join {
  resolve(machines: AnnouncedMachine[]): void;
  reject(err: unknown): void;
}

export class MachineSocket implements MachineLink {
  readonly #base: string;
  readonly #url: string;
  readonly #token: string;
  readonly #hello: AnnouncedMachine;
  readonly #pingMs: number;
  readonly #warn: (message: string) => void;
  readonly #wakes = new Set<() => void>();
  readonly #channels = new Map<string, Set<(message: unknown) => void>>();
  readonly #connections = new Set<(open: boolean) => void>();
  #joins: Join[] = [];
  #socket: WebSocket | undefined;
  #welcome: AnnouncedMachine[] | undefined;
  #joined = false;
  #failing = false;
  #closed = false;
  #heard = false;
  #delay = FIRST_RETRY_MS;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #ping: ReturnType<typeof setInterval> | undefined;

  constructor(
    connection: ApiConnection,
    hello: AnnouncedMachine,
    options: MachineSocketOptions = {},
  ) {
    this.#base = connection.url.replace(/\/+$/, "");
    this.#url = `${this.#base.replace(/^http/, "ws")}/machine`;
    this.#token = connection.token;
    this.#hello = hello;
    this.#pingMs = options.pingMs ?? MACHINE_PING_MS;
    this.#warn = options.warn ?? (() => {});
  }

  join(): Promise<AnnouncedMachine[]> {
    if (this.#welcome !== undefined) {
      return Promise.resolve(this.#welcome);
    }
    const joined = new Promise<AnnouncedMachine[]>((resolve, reject) => {
      this.#joins.push({ resolve, reject });
    });
    this.#connect();
    return joined;
  }

  onConnection(listener: (open: boolean) => void): () => void {
    this.#connections.add(listener);
    return () => this.#connections.delete(listener);
  }

  watch(wake: () => void): () => void {
    this.#wakes.add(wake);
    this.#connect();
    return () => this.#wakes.delete(wake);
  }

  subscribe(channel: string, listener: (message: unknown) => void): () => void {
    let listeners = this.#channels.get(channel);
    if (listeners === undefined) {
      listeners = new Set();
      this.#channels.set(channel, listeners);
      this.#send({ type: "subscribe", channel });
    }
    listeners.add(listener);
    this.#connect();
    const subscribed = listeners;
    return () => {
      subscribed.delete(listener);
      if (subscribed.size === 0 && this.#channels.get(channel) === subscribed) {
        this.#channels.delete(channel);
        this.#send({ type: "unsubscribe", channel });
      }
    };
  }

  publish(channel: string, message: unknown): boolean {
    return this.#send({ type: "publish", channel, message });
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#retry);
    clearInterval(this.#ping);
    for (const { reject } of this.#joins.splice(0)) {
      reject(
        new Error("The machine socket closed before the API accepted it."),
      );
    }
    const socket = this.#socket;
    if (socket === undefined || socket.readyState === WebSocket.CLOSED) {
      return;
    }
    const closed = new Promise<void>((resolve) =>
      socket.once("close", () => resolve()),
    );
    socket.close(1000);
    const timer = setTimeout(() => socket.terminate(), CLOSE_WAIT_MS);
    await closed;
    clearTimeout(timer);
  }

  #send(message: MachineMessage): boolean {
    const socket = this.#socket;
    if (this.#welcome === undefined || socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    socket.send(JSON.stringify(message));
    return true;
  }

  #connect(): void {
    if (
      this.#closed ||
      this.#socket !== undefined ||
      this.#retry !== undefined
    ) {
      return;
    }
    const socket = new WebSocket(this.#url, {
      headers: { authorization: `Bearer ${this.#token}` },
    });
    this.#socket = socket;
    let failure: unknown;
    socket.on("open", () => {
      const hello: MachineMessage = { type: "hello", ...this.#hello };
      socket.send(JSON.stringify(hello));
    });
    socket.on("message", (data) => this.#receive(socket, String(data)));
    socket.on("error", (err) => {
      failure ??= err;
    });
    socket.on("close", () => this.#dropped(socket, failure));
  }

  #receive(socket: WebSocket, text: string): void {
    this.#heard = true;
    if (text === MACHINE_PING) {
      socket.send(MACHINE_PONG);
      return;
    }
    if (text === MACHINE_PONG) {
      return;
    }
    let message: ApiMessage;
    try {
      message = JSON.parse(text) as ApiMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case "welcome":
        this.#opened(socket, message.machines);
        return;
      case "appended":
        this.#wake();
        return;
      case "signal":
        this.#signal(message.channel, message.message);
        return;
    }
  }

  #opened(socket: WebSocket, machines: AnnouncedMachine[]): void {
    this.#welcome = machines;
    this.#joined = true;
    this.#failing = false;
    this.#delay = FIRST_RETRY_MS;
    this.#ping = setInterval(() => {
      if (!this.#heard) {
        socket.terminate();
        return;
      }
      this.#heard = false;
      socket.send(MACHINE_PING);
    }, this.#pingMs);
    for (const channel of this.#channels.keys()) {
      this.#send({ type: "subscribe", channel });
    }
    for (const { resolve } of this.#joins.splice(0)) {
      resolve(machines);
    }
    this.#notify(true);
    this.#wake();
  }

  #dropped(socket: WebSocket, failure: unknown): void {
    if (this.#socket !== socket) {
      return;
    }
    this.#socket = undefined;
    clearInterval(this.#ping);
    const wasOpen = this.#welcome !== undefined;
    this.#welcome = undefined;
    if (wasOpen) {
      this.#notify(false);
    }
    if (this.#closed) {
      return;
    }
    if (!this.#joined) {
      const err = this.#failure(failure);
      for (const { reject } of this.#joins.splice(0)) {
        reject(err);
      }
    }
    if (!this.#failing) {
      this.#failing = true;
      this.#warn(
        `The socket to ${this.#url} closed, reconnecting` +
          (failure === undefined ? "." : `: ${reason(failure)}`),
      );
    }
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      this.#connect();
    }, this.#delay);
    this.#delay = Math.min(this.#delay * 2, LAST_RETRY_MS);
  }

  #failure(failure: unknown): ApiClientError {
    const status = /Unexpected server response: (\d+)/.exec(
      reason(failure),
    )?.[1];
    if (status !== undefined) {
      return new ApiClientError(`GET ${this.#url} answered ${status}.`, {
        status: Number(status),
      });
    }
    return new ApiClientError(
      `Cannot reach the API at ${this.#base}` +
        (failure === undefined ? "." : `: ${reason(failure)}`),
      { cause: failure },
    );
  }

  #wake(): void {
    for (const wake of [...this.#wakes]) {
      wake();
    }
  }

  #signal(channel: string, message: unknown): void {
    for (const listener of [...(this.#channels.get(channel) ?? [])]) {
      try {
        listener(message);
      } catch (err) {
        this.#warn(`A listener on "${channel}" threw: ${reason(err)}`);
      }
    }
  }

  #notify(open: boolean): void {
    for (const listener of [...this.#connections]) {
      listener(open);
    }
  }
}
