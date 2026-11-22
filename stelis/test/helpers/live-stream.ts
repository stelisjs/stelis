import { once } from "node:events";
import WebSocket from "ws";
import type { Envelope } from "../../src/core/eventsourcing/definitions/event.js";
import {
  LIVE_STREAM_PATH,
  LIVE_STREAM_PROTOCOL,
  tokenProtocol,
  type LiveMessage,
  type LiveRequest,
} from "../../src/shared/live-stream.js";

export type Message = LiveMessage<Envelope>;

export interface LiveStreamOptions {
  query?: string;
  headers?: Record<string, string>;
  token?: string;
  origin?: string;
}

export interface LiveStream {
  readonly socket: WebSocket;
  next(): Promise<Message>;
  take(count: number): Promise<Message[]>;
  untilCaughtUp(): Promise<Message[]>;
  request(request: LiveRequest): void;
  close(): Promise<void>;
}

const open = new Set<WebSocket>();

export async function closeLiveStreams(): Promise<void> {
  await Promise.all([...open].map((socket) => closeSocket(socket)));
}

export async function openLiveStream(
  baseUrl: string,
  { query = "", headers = {}, token, origin }: LiveStreamOptions = {},
): Promise<LiveStream> {
  const protocols = [
    LIVE_STREAM_PROTOCOL,
    ...(token === undefined ? [] : [tokenProtocol(token)]),
  ];
  const socket = new WebSocket(
    `${baseUrl.replace(/^http/, "ws")}${LIVE_STREAM_PATH}${query}`,
    protocols,
    { headers, ...(origin === undefined ? {} : { origin }) },
  );
  const queued: Message[] = [];
  const waiting: {
    resolve(message: Message): void;
    reject(error: Error): void;
  }[] = [];
  socket.on("message", (raw) => {
    const message = JSON.parse((raw as Buffer).toString()) as Message;
    const waiter = waiting.shift();
    if (waiter === undefined) {
      queued.push(message);
    } else {
      waiter.resolve(message);
    }
  });
  socket.on("close", () => {
    for (const waiter of waiting.splice(0)) {
      waiter.reject(new Error("the stream closed"));
    }
  });
  await once(socket, "open");
  open.add(socket);

  const next = () => {
    const message = queued.shift();
    if (message !== undefined) {
      return Promise.resolve(message);
    }
    if (socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("the stream closed"));
    }
    return new Promise<Message>((resolve, reject) =>
      waiting.push({ resolve, reject }),
    );
  };
  return {
    socket,
    next,
    async take(count) {
      const messages: Message[] = [];
      while (messages.length < count) {
        messages.push(await next());
      }
      return messages;
    },
    async untilCaughtUp() {
      const messages: Message[] = [];
      let message: Message;
      do {
        message = await next();
        messages.push(message);
      } while (message.type !== "caught-up");
      return messages;
    },
    request(request) {
      socket.send(JSON.stringify(request));
    },
    close: () => closeSocket(socket),
  };
}

export async function refusedStatus(
  baseUrl: string,
  options: LiveStreamOptions = {},
): Promise<number> {
  try {
    const stream = await openLiveStream(baseUrl, options);
    await stream.close();
  } catch (error) {
    const status = /Unexpected server response: (\d+)/.exec(String(error))?.[1];
    if (status !== undefined) {
      return Number(status);
    }
    throw error;
  }
  throw new Error("the handshake was accepted");
}

export function events(messages: readonly Message[]): Envelope[] {
  return messages.flatMap((message) =>
    message.type === "event" ? [message.event] : [],
  );
}

async function closeSocket(socket: WebSocket): Promise<void> {
  open.delete(socket);
  if (socket.readyState === WebSocket.CLOSED) {
    return;
  }
  const closed = once(socket, "close");
  socket.terminate();
  await closed;
}
