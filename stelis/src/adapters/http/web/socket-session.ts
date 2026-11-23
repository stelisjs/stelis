export interface TextSocket {
  send(text: string): void | Promise<void>;
  close(code?: number, reason?: string): void;
}

export interface SocketSession {
  message(text: string): void;
  closed(code: number): void;
}
