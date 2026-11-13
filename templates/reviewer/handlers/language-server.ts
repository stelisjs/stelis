import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface LanguageServer {
  name: string;
  command: string[];
  languages: Record<string, string>;
  initializationOptions?: unknown;
}

export const LANGUAGE_SERVERS: LanguageServer[] = [
  {
    name: "typescript",
    command: [
      process.execPath,
      fileURLToPath(import.meta.resolve("typescript-language-server/lib/cli.mjs")),
      "--stdio",
    ],
    languages: {
      ".ts": "typescript",
      ".mts": "typescript",
      ".cts": "typescript",
      ".tsx": "typescriptreact",
      ".js": "javascript",
      ".mjs": "javascript",
      ".cjs": "javascript",
      ".jsx": "javascriptreact",
    },
    initializationOptions: { tsserver: { useSyntaxServer: "never" } },
  },
];

export interface Position {
  line: number;
  character: number;
}
interface Range {
  start: Position;
  end: Position;
}
type Location = { uri: string; range: Range };
type LocationLink = { targetUri: string; targetSelectionRange: Range };
export interface Target {
  file: string;
  range: Range;
}

interface Message {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string };
}

class Connection {
  private nextId = 1;
  private buffer = Buffer.alloc(0);
  private readonly pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();
  private readonly documents = new Map<string, { version: number; text: string }>();
  private readonly child: ChildProcessByStdio<Writable, Readable, null>;

  constructor(child: ChildProcessByStdio<Writable, Readable, null>) {
    this.child = child;
    child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    child.on("exit", () => {
      for (const waiting of this.pending.values()) {
        waiting.reject(new Error("The language server exited."));
      }
      this.pending.clear();
    });
  }

  request<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  sync(uri: string, languageId: string, text: string): void {
    const open = this.documents.get(uri);
    if (open?.text === text) {
      return;
    }
    const version = (open?.version ?? 0) + 1;
    this.documents.set(uri, { version, text });
    if (open) {
      this.notify("textDocument/didChange", {
        textDocument: { uri, version },
        contentChanges: [{ text }],
      });
      return;
    }
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId, version, text } });
  }

  stop(): void {
    this.child.kill();
  }

  private write(message: Message): void {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    this.child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        return;
      }
      const header = this.buffer.subarray(0, headerEnd).toString();
      const length = Number(/Content-Length: *(\d+)/i.exec(header)?.[1]);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) {
        return;
      }
      const message = JSON.parse(this.buffer.subarray(start, start + length).toString()) as Message;
      this.buffer = this.buffer.subarray(start + length);
      this.handle(message);
    }
  }

  private handle(message: Message): void {
    if (message.method === undefined) {
      const waiting = this.pending.get(Number(message.id));
      this.pending.delete(Number(message.id));
      if (message.error) {
        waiting?.reject(new Error(message.error.message));
      } else {
        waiting?.resolve(message.result);
      }
      return;
    }
    if (message.id === undefined) {
      return;
    }
    if (message.method !== "workspace/configuration") {
      this.write({ id: message.id, result: null });
      return;
    }
    const items = (message.params as { items?: unknown[] }).items ?? [];
    this.write({ id: message.id, result: items.map(() => null) });
  }
}

const connections = new Map<string, Promise<Connection>>();

async function start(repo: string, server: LanguageServer): Promise<Connection> {
  const [command = "", ...args] = server.command;
  const child = spawn(command, args, { cwd: repo, stdio: ["pipe", "pipe", "ignore"] });
  const connection = new Connection(child);
  const failed = new Promise<never>((_, reject) => {
    child.on("error", (error) =>
      reject(new Error(`The ${server.name} language server did not start: ${error.message}`)),
    );
  });
  const rootUri = pathToFileURL(repo).href;
  await Promise.race([
    failed,
    connection.request("initialize", {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: basename(repo) }],
      initializationOptions: server.initializationOptions,
      capabilities: {
        textDocument: { definition: { linkSupport: true } },
        workspace: { configuration: true, workspaceFolders: true },
      },
    }),
  ]);
  connection.notify("initialized", {});
  return connection;
}

function connect(repo: string, server: LanguageServer): Promise<Connection> {
  const key = `${server.name}:${repo}`;
  let connection = connections.get(key);
  if (!connection) {
    connection = start(repo, server);
    connection.catch(() => connections.delete(key));
    connections.set(key, connection);
  }
  return connection;
}

export function serverFor(path: string): LanguageServer | undefined {
  const extension = extname(path).toLowerCase();
  return LANGUAGE_SERVERS.find((server) => extension in server.languages);
}

export async function definitionsAt(
  repo: string,
  path: string,
  text: string,
  position: Position,
): Promise<Target[]> {
  const server = serverFor(path);
  if (!server) {
    throw new Error(`No language server reads ${extname(path) || basename(path)} files.`);
  }
  const connection = await connect(repo, server);
  const uri = pathToFileURL(resolve(repo, path)).href;
  connection.sync(uri, server.languages[extname(path).toLowerCase()]!, text);
  const found = await connection.request<Location | Array<Location | LocationLink> | null>(
    "textDocument/definition",
    { textDocument: { uri }, position },
  );
  return (Array.isArray(found) ? found : found ? [found] : []).map((location) =>
    "targetUri" in location
      ? { file: fileURLToPath(location.targetUri), range: location.targetSelectionRange }
      : { file: fileURLToPath(location.uri), range: location.range },
  );
}

export async function stopLanguageServers(): Promise<void> {
  const running = [...connections.values()];
  connections.clear();
  for (const connection of await Promise.allSettled(running)) {
    if (connection.status === "fulfilled") {
      connection.value.stop();
    }
  }
}
