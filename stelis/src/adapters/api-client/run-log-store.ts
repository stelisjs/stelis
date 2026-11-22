import type { RunLogReads, RunLogSink } from "../../core/runs/ports/run-log.js";
import type { ApiClient } from "./client.js";

export class ApiRunLogs implements RunLogSink, RunLogReads {
  readonly #client: ApiClient;

  constructor(client: ApiClient) {
    this.#client = client;
  }

  async append(runId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) {
      return;
    }
    await this.#client.request(
      "POST",
      `/run-logs/${encodeURIComponent(runId)}`,
      {
        body: { chunks },
      },
    );
  }

  async read(runId: string): Promise<readonly string[]> {
    const { chunks } = await this.#client.request<{ chunks: string[] }>(
      "GET",
      `/run-logs/${encodeURIComponent(runId)}`,
    );
    return chunks;
  }
}
