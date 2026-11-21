import type { RunLogReads, RunLogSink } from "../../core/runs/ports/run-log.js";
import type { CentralHttp } from "./http.js";

export class CentralRunLogs implements RunLogSink, RunLogReads {
  readonly #http: CentralHttp;

  constructor(http: CentralHttp) {
    this.#http = http;
  }

  async append(runId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) {
      return;
    }
    await this.#http.request("POST", `/run-logs/${encodeURIComponent(runId)}`, {
      body: { chunks },
    });
  }

  async read(runId: string): Promise<readonly string[]> {
    const { chunks } = await this.#http.request<{ chunks: string[] }>(
      "GET",
      `/run-logs/${encodeURIComponent(runId)}`,
    );
    return chunks;
  }
}
