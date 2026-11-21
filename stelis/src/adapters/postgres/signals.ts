import { randomUUID } from "node:crypto";
import { Client, type Pool } from "pg";
import type { Signals } from "../../core/runs/ports/signals.js";
import { reason } from "../../shared/reason.js";
import { assertSafeIdentifier } from "./sql.js";

const MAX_PAYLOAD = 7_000;
const MAX_PART = 6_000;
const RECONNECT_MS = 1_000;

interface Part {
  "~part": string;
  index: number;
  count: number;
  text: string;
}

function isPart(value: unknown): value is Part {
  return typeof value === "object" && value !== null && "~part" in value;
}

export interface PostgresSignalsOptions {
  schema?: string;
  warn?: (message: string) => void;
}

export class PostgresSignals implements Signals {
  readonly #pool: Pool;
  readonly #schema: string;
  readonly #warn: (message: string) => void;
  readonly #listeners = new Map<string, Set<(message: unknown) => void>>();
  readonly #parts = new Map<string, string[]>();
  #client: Client | undefined;
  #connecting: Promise<void> | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  #published: Promise<void> = Promise.resolve();

  constructor(pool: Pool, options: PostgresSignalsOptions = {}) {
    this.#pool = pool;
    this.#schema = options.schema ?? "public";
    this.#warn = options.warn ?? (() => {});
    assertSafeIdentifier(this.#schema);
  }

  publish(channel: string, message: unknown): Promise<void> {
    assertSafeIdentifier(channel);
    const payloads = split(JSON.stringify(message));
    const sent = this.#published.then(async () => {
      for (const payload of payloads) {
        await this.#pool.query("select pg_notify($1, $2)", [this.#channel(channel), payload]);
      }
    });
    this.#published = sent.catch(() => {});
    return sent;
  }

  subscribe(channel: string, listener: (message: unknown) => void): () => void {
    assertSafeIdentifier(channel);
    let listeners = this.#listeners.get(channel);
    if (listeners === undefined) {
      listeners = new Set();
      this.#listeners.set(channel, listeners);
      void this.#listen(channel);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#retry);
    await this.#published;
    const client = this.#client;
    this.#client = undefined;
    await client?.end().catch(() => {});
  }

  #channel(channel: string): string {
    return `${this.#schema}.${channel}`;
  }

  async #listen(channel: string): Promise<void> {
    try {
      await this.#connect();
      await this.#client?.query(`listen "${this.#channel(channel)}"`);
    } catch (err) {
      this.#warn(`Listening on "${channel}" failed: ${reason(err)}`);
    }
  }

  #connect(): Promise<void> {
    if (this.#client !== undefined) {
      return Promise.resolve();
    }
    this.#connecting ??= this.#open().finally(() => {
      this.#connecting = undefined;
    });
    return this.#connecting;
  }

  async #open(): Promise<void> {
    const client = new Client(this.#pool.options);
    const lost = () => {
      if (this.#client !== client) {
        return;
      }
      this.#client = undefined;
      void client.end().catch(() => {});
      if (!this.#closed) {
        this.#retry = setTimeout(() => void this.#reconnect(), RECONNECT_MS);
      }
    };
    client.on("error", lost);
    client.on("end", lost);
    client.on("notification", ({ channel, payload }) => {
      const prefix = `${this.#schema}.`;
      if (payload !== undefined && channel.startsWith(prefix)) {
        this.#receive(channel.slice(prefix.length), payload);
      }
    });
    await client.connect();
    if (this.#closed) {
      await client.end();
      return;
    }
    this.#client = client;
  }

  async #reconnect(): Promise<void> {
    for (const channel of this.#listeners.keys()) {
      await this.#listen(channel);
    }
  }

  #receive(channel: string, payload: string): void {
    let message: unknown;
    try {
      message = JSON.parse(payload);
    } catch {
      return;
    }
    if (isPart(message)) {
      const parts = this.#parts.get(message["~part"]) ?? [];
      parts[message.index] = message.text;
      if (parts.filter((part) => part !== undefined).length < message.count) {
        this.#parts.set(message["~part"], parts);
        return;
      }
      this.#parts.delete(message["~part"]);
      try {
        message = JSON.parse(parts.join(""));
      } catch {
        return;
      }
    }
    for (const listener of this.#listeners.get(channel) ?? []) {
      try {
        listener(message);
      } catch (err) {
        this.#warn(`A listener on "${channel}" threw: ${reason(err)}`);
      }
    }
  }
}

function split(text: string): string[] {
  if (Buffer.byteLength(text) <= MAX_PAYLOAD) {
    return [text];
  }
  const pieces: string[] = [];
  let piece = "";
  let size = 0;
  for (const char of text) {
    const encoded = Buffer.byteLength(JSON.stringify(char)) - 2;
    if (size + encoded > MAX_PART) {
      pieces.push(piece);
      piece = "";
      size = 0;
    }
    piece += char;
    size += encoded;
  }
  pieces.push(piece);
  const id = randomUUID();
  return pieces.map((part, index) =>
    JSON.stringify({ "~part": id, index, count: pieces.length, text: part }),
  );
}
