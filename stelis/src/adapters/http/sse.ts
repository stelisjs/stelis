import { once } from "node:events";
import type { Response } from "express";

export interface SseStream {
  readonly signal: AbortSignal;
  write(frame: string): Promise<void>;
  end(): void;
}

export class SseStreams {
  readonly #heartbeatMs: number;
  readonly #open = new Set<AbortController>();

  constructor(heartbeatMs: number) {
    this.#heartbeatMs = heartbeatMs;
  }

  open(res: Response): SseStream {
    const controller = new AbortController();
    this.#open.add(controller);
    res.on("close", () => controller.abort());
    res.on("error", () => controller.abort());

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.flushHeaders();

    const heartbeat = setInterval(
      () => res.write(": ping\n\n"),
      this.#heartbeatMs,
    );
    const end = () => {
      clearInterval(heartbeat);
      this.#open.delete(controller);
      if (!res.writableEnded) {
        res.end();
      }
    };
    controller.signal.addEventListener("abort", end, { once: true });
    return {
      signal: controller.signal,
      async write(frame) {
        if (!res.write(frame)) {
          await once(res, "drain", { signal: controller.signal }).catch(
            () => {},
          );
        }
      },
      end,
    };
  }

  closeAll(): void {
    for (const controller of this.#open) {
      controller.abort();
    }
  }
}
