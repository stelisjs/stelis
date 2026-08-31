// An `EventSource` for tests that talk to a real server. No test environment
// supplies a usable one: happy-dom ships none, and Node's (behind
// `--experimental-eventsource`) dispatches Node `Event`s into happy-dom's
// `EventTarget`, which rejects them.
//
// Deliberately just the parser and nothing else, with no automatic reconnect. What
// the client does with a reconnect is covered against a mock, and the server's
// half of the resume is asserted over raw HTTP.

export class FetchEventSource extends EventTarget {
  // Replaces the global for the duration of a suite; returns the undo.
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
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        // A frame ends at a blank line; anything after the last one is a
        // partial frame that the next read completes.
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          this.#dispatchFrame(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // `close()` aborts the read, and so does the server going away. Neither is
      // a failure a listener could do anything about.
    }
  }

  #dispatchFrame(frame: string): void {
    let type = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      // A line with no colon is a field with an empty value; one starting with
      // a colon is a comment (the server's heartbeat).
      if (line === "" || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") type = value;
      else if (field === "data") data.push(value);
    }
    if (data.length === 0) return;
    this.dispatchEvent(new MessageEvent(type, { data: data.join("\n") }));
  }
}
