// A stand-in for the Orchid API, for the CLI behaviour that is about what the
// server answers rather than about what it does: a long poll re-entering on 204,
// a retry, an error body. Replies are queued by the test, so no timing has to be
// arranged and nothing has to be waited out.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubReply {
  status: number;
  body?: unknown;
}

export interface StubServer {
  url: string;
  // Answers the next requests in order; the last reply repeats once the queue
  // runs out, so a poll that re-enters more often than expected still ends.
  reply(...replies: StubReply[]): void;
  // "GET /api/tasks/t-1/wait", in the order received.
  readonly requests: string[];
  close(): Promise<void>;
}

export async function startStubServer(): Promise<StubServer> {
  let queue: StubReply[] = [{ status: 200 }];
  const requests: string[] = [];

  const server: Server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    // Read and dropped, so a client that sends a body (a checkpoint upload) gets
    // the queued reply rather than a reset connection.
    req.resume();
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply.body === undefined) {
      res.writeHead(reply.status).end();
      return;
    }
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    reply: (...replies) => {
      queue = replies;
    },
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}
