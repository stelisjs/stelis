import { setTimeout as delay } from "node:timers/promises";
import type { REST } from "@discordjs/rest";
import {
  WebSocketManager,
  WebSocketShard,
  WebSocketShardEvents,
  SimpleContextFetchingStrategy,
  managerToFetchingStrategyOptions,
  type WebSocketShardDestroyOptions,
} from "@discordjs/ws";
import {
  GatewayIntentBits,
  GatewayDispatchEvents,
  GatewayCloseCodes,
  type GatewayDispatchPayload,
} from "@discordjs/core";
import { discordMessage, toPayload } from "./schemas.js";

export async function listenForMessages(
  rest: REST,
  token: string,
  signal: AbortSignal,
  receive: (message: ReturnType<typeof toPayload>) => Promise<void>,
): Promise<void> {
  const connection = new WebSocketManager({
    token,
    rest,
    intents:
      GatewayIntentBits.GuildMessages |
      GatewayIntentBits.DirectMessages |
      GatewayIntentBits.MessageContent,
  });
  const shards: ListenerConnection[] = [];
  const stopped = new AbortController();
  const active = AbortSignal.any([signal, stopped.signal]);
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const finished = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  void finished.catch(() => {});
  const warn = (message: string) => console.warn(message);
  let pending = Promise.resolve();
  const describe = (error: unknown) =>
    String(error instanceof Error ? error.message : error).replaceAll(token, "[redacted]");
  const onAbort = () => finish();

  const onClosed = (code: number) => {
    if (active.aborted) return;
    if (
      [
        GatewayCloseCodes.AuthenticationFailed,
        GatewayCloseCodes.InvalidShard,
        GatewayCloseCodes.ShardingRequired,
        GatewayCloseCodes.InvalidAPIVersion,
        GatewayCloseCodes.InvalidIntents,
        GatewayCloseCodes.DisallowedIntents,
      ].includes(code)
    ) {
      fail(
        new Error(
          `Discord connection closed with code ${code}. Check the bot token and enabled intents.`,
        ),
      );
    } else {
      warn(`Discord message listener disconnected with code ${code}; reconnecting.`);
    }
  };
  const onMessage = (event: GatewayDispatchPayload) => {
    if (active.aborted || event.t !== GatewayDispatchEvents.MessageCreate) return;
    const parsed = discordMessage.safeParse(event.d);
    if (!parsed.success) {
      warn("Discord message listener received an invalid MESSAGE_CREATE payload.");
      return;
    }
    const message = toPayload(parsed.data);
    pending = pending
      .then(async () => {
        let retryMs = 1000;
        while (!active.aborted) {
          try {
            await receive(message);
            return;
          } catch (error) {
            if (active.aborted) return;
            warn(
              `Discord message ${message.messageId} could not be recorded; retrying: ${describe(error)}`,
            );
            await delay(retryMs, undefined, { signal: active });
            retryMs = Math.min(retryMs * 2, 30_000);
          }
        }
      })
      .catch((error) => {
        if (!active.aborted) warn(`Discord message listener import failed: ${describe(error)}`);
      });
  };

  signal.addEventListener("abort", onAbort, { once: true });
  try {
    signal.throwIfAborted();
    // Finish discovery before connecting so cancellation cannot leave a late connection.
    const settings = await managerToFetchingStrategyOptions(connection);
    const ids = await connection.getShardIds();
    signal.throwIfAborted();
    if (settings.gatewayInformation.session_start_limit.remaining < ids.length) {
      throw new Error("Discord session start limit reached; retry after the session limit resets.");
    }
    for (const id of ids) {
      const shard = new ListenerConnection(
        new SimpleContextFetchingStrategy(connection, settings),
        id,
      );
      shard.on(WebSocketShardEvents.Dispatch, onMessage);
      shard.on(WebSocketShardEvents.Closed, onClosed);
      shard.on(WebSocketShardEvents.Error, (error) =>
        warn(`Discord message listener error: ${describe(error)}`),
      );
      shard.on(WebSocketShardEvents.SocketError, (error) =>
        warn(`Discord message listener connection error: ${describe(error)}`),
      );
      shards.push(shard);
    }
    await Promise.race([Promise.all(shards.map((shard) => shard.connect())), finished]);
    await finished;
  } catch (error) {
    if (!signal.aborted) throw new Error(`Discord message listener failed: ${describe(error)}`);
  } finally {
    stopped.abort();
    try {
      await Promise.all(shards.map((shard) => shard.destroy()));
    } finally {
      await pending;
      rest.clearHashSweeper();
      rest.clearHandlerSweeper();
      signal.removeEventListener("abort", onAbort);
    }
  }
}

// @discordjs/ws 2.x may request reconnection while destroy aborts its ready wait.
// Share terminal shutdown so the nested destroy cannot replace the close callback.
class ListenerConnection extends WebSocketShard {
  #shutdown: Promise<void> | undefined;
  #recoveries = new Set<Promise<void>>();

  override destroy(options: WebSocketShardDestroyOptions = {}): Promise<void> {
    if (this.#shutdown) return this.#shutdown;
    if (options.recover !== undefined) {
      const recovery = super.destroy(options);
      this.#recoveries.add(recovery);
      const finished = () => {
        this.#recoveries.delete(recovery);
      };
      void recovery.then(finished, finished);
      return recovery;
    }
    this.#shutdown = Promise.resolve().then(async () => {
      await super.destroy(options);
      await Promise.allSettled([...this.#recoveries]);
      // A reconnect already waiting on its backoff may have opened another socket.
      await super.destroy(options);
      this.removeAllListeners();
    });
    return this.#shutdown;
  }
}
