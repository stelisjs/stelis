export class FetchEventSource extends EventTarget {
  static install(): () => void {
    const previous = (globalThis as { EventSource?: unknown }).EventSource;
    (globalThis as { EventSource?: unknown }).EventSource = FetchEventSource;
    return () => {
      (globalThis as { EventSource?: unknown }).EventSource = previous;
    };
  }

  readonly url: string;
  readonly #controller = new AbortController();

  constructor(url: string) {
    super();
    this.url = url;
    void this.#run();
  }

  close(): void {
    this.#controller.abort();
  }

  async #run(): Promise<void> {
    let buffer = "";
    try {
      const response = await fetch(this.url, {
        headers: { accept: "text/event-stream" },
        signal: this.#controller.signal,
      });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          this.#dispatchFrame(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      return;
    }
  }

  #dispatchFrame(frame: string): void {
    let type = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (line === "" || line.startsWith(":")) {
        continue;
      }
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") {
        type = value;
      } else if (field === "data") {
        data.push(value);
      }
    }
    if (data.length === 0) {
      return;
    }
    this.dispatchEvent(new MessageEvent(type, { data: data.join("\n") }));
  }
}
