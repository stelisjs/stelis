import type {
  DurableObjectState,
  DurableObjectStorage,
  R2Bucket,
  WebSocket as ObjectSocket,
  WebSocketRequestResponsePair,
} from "@cloudflare/workers-types";
import { LIVE_STREAM_PROTOCOL } from "../../shared/live-stream.js";
import { MACHINE_PING, MACHINE_PONG } from "../../shared/machine-socket.js";

const ABNORMAL_CLOSURE = 1006;
const INTERNAL_ERROR = 1011;

export type ObjectAdmission =
  | { kind: "page"; stream: { fromPosition: number; resumed?: true } }
  | { kind: "terminal" }
  | { kind: "machine" };

export interface ObjectHost {
  storage: DurableObjectStorage;
  files: R2Bucket | undefined;
  token: string;
  setAlarm(at: number | undefined): void;
}

export interface ObjectTextSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

export interface ObjectSession {
  message(text: string): void;
  closed(code: number): void;
}

export interface ObjectApi<Admitted extends ObjectAdmission> {
  head: number;
  fetch(request: Request): Promise<Response>;
  admit(request: Request): Promise<Response | Admitted>;
  session(
    socket: ObjectTextSocket,
    admitted: Admitted,
    save: (admitted: Admitted) => void,
  ): ObjectSession;
  alarm(): void;
}

export interface ObjectEnv {
  readonly FILES?: R2Bucket;
  readonly STELIS_TOKEN?: string;
}

interface Runtime {
  WebSocketPair: new () => { 0: ObjectSocket; 1: ObjectSocket };
  WebSocketRequestResponsePair: new (
    request: string,
    response: string,
  ) => WebSocketRequestResponsePair;
}

export type LogObject = new (
  ctx: DurableObjectState,
  env: ObjectEnv,
) => {
  fetch(request: Request): Promise<Response>;
  webSocketMessage(ws: ObjectSocket, message: string | ArrayBuffer): void;
  webSocketClose(ws: ObjectSocket, code: number): void;
  webSocketError(ws: ObjectSocket): void;
  alarm(): void;
};

export function logObject<Admitted extends ObjectAdmission>(
  open: (host: ObjectHost) => Promise<ObjectApi<Admitted>>,
): LogObject {
  return class Log {
    readonly #ctx: DurableObjectState;
    readonly #sessions = new Map<ObjectSocket, ObjectSession>();
    #api: ObjectApi<Admitted> | undefined;

    constructor(ctx: DurableObjectState, env: ObjectEnv) {
      this.#ctx = ctx;
      const { WebSocketRequestResponsePair } = runtime();
      ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair(MACHINE_PING, MACHINE_PONG),
      );
      void ctx.blockConcurrencyWhile(async () => {
        const api = await open({
          storage: ctx.storage,
          files: env.FILES,
          token: env.STELIS_TOKEN ?? "",
          setAlarm: (at) => {
            void (at === undefined
              ? ctx.storage.deleteAlarm()
              : ctx.storage.setAlarm(at));
          },
        });
        this.#api = api;
        for (const ws of ctx.getWebSockets()) {
          const admitted = ws.deserializeAttachment() as Admitted | null;
          if (admitted === null) {
            ws.close(INTERNAL_ERROR);
            continue;
          }
          this.#attach(
            ws,
            admitted.kind === "page" ? resumed(admitted, api.head) : admitted,
          );
        }
      });
    }

    async fetch(request: Request): Promise<Response> {
      const api = this.#opened();
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return api.fetch(request);
      }
      const admitted = await api.admit(request);
      if (admitted instanceof Response) {
        return admitted;
      }
      const { WebSocketPair } = runtime();
      const { 0: client, 1: server } = new WebSocketPair();
      this.#ctx.acceptWebSocket(server);
      server.serializeAttachment(admitted);
      this.#attach(server, admitted);
      const offered = (request.headers.get("sec-websocket-protocol") ?? "")
        .split(",")
        .map((protocol) => protocol.trim());
      return new Response(null, {
        status: 101,
        webSocket: client,
        ...(admitted.kind !== "machine" &&
        offered.includes(LIVE_STREAM_PROTOCOL)
          ? { headers: { "sec-websocket-protocol": LIVE_STREAM_PROTOCOL } }
          : {}),
      } as ResponseInit);
    }

    webSocketMessage(ws: ObjectSocket, message: string | ArrayBuffer): void {
      this.#sessions
        .get(ws)
        ?.message(
          typeof message === "string"
            ? message
            : new TextDecoder().decode(message),
        );
    }

    webSocketClose(ws: ObjectSocket, code: number): void {
      this.#sessions.get(ws)?.closed(code);
      this.#sessions.delete(ws);
    }

    webSocketError(ws: ObjectSocket): void {
      this.webSocketClose(ws, ABNORMAL_CLOSURE);
    }

    alarm(): void {
      this.#opened().alarm();
    }

    #opened(): ObjectApi<Admitted> {
      if (this.#api === undefined) {
        throw new Error("The Log object did not open its API.");
      }
      return this.#api;
    }

    #attach(ws: ObjectSocket, admitted: Admitted): void {
      const socket: ObjectTextSocket = {
        send(text) {
          try {
            ws.send(text);
          } catch {
            return;
          }
        },
        close(code, reason) {
          try {
            ws.close(code, reason);
          } catch {
            return;
          }
        },
      };
      this.#sessions.set(
        ws,
        this.#opened().session(socket, admitted, (next) =>
          ws.serializeAttachment(next),
        ),
      );
    }
  };
}

function resumed<Admitted extends ObjectAdmission>(
  admitted: Admitted,
  head: number,
): Admitted {
  return admitted.kind === "page"
    ? {
        ...admitted,
        stream: { ...admitted.stream, fromPosition: head, resumed: true },
      }
    : admitted;
}

function runtime(): Runtime {
  return globalThis as unknown as Runtime;
}
