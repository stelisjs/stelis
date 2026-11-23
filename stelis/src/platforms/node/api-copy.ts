import { ApiEventStore } from "../../adapters/api-client/event-store.js";
import type { RunLogPage } from "../../core/runs/ports/run-log.js";
import { tokenClient } from "./api-client.js";
import type { CopyableLog } from "./stores.js";

type WireRunLogPage = Omit<RunLogPage, "entries"> & {
  entries: (Omit<RunLogPage["entries"][number], "recordedAt"> & {
    recordedAt: string;
  })[];
};

export function isApiUrl(db: string): boolean {
  return /^https?:\/\//.test(db);
}

export function openApiToCopy(url: string): CopyableLog {
  const client = tokenClient(url, "`stelis copy-log`");
  const store = new ApiEventStore(client);
  const runLogs = async (after: string): Promise<RunLogPage> => {
    const page = await client.request<WireRunLogPage>("GET", "/run-logs", {
      query: { after },
    });
    return {
      ...page,
      entries: page.entries.map((entry) => ({
        ...entry,
        recordedAt: new Date(entry.recordedAt),
      })),
    };
  };
  return {
    readEvents: () => store.read(),
    readRunLogs: runLogs,
    writeEvents: async (rows) => {
      await client.request("POST", "/store/import", { body: { rows } });
    },
    writeRunLogs: async (entries) => {
      await client.request("POST", "/run-logs", { body: { entries } });
    },
    isEmpty: async () =>
      (await store.head()) === 0 && (await runLogs("0")).entries.length === 0,
    count: async () =>
      (await client.request<{ count: number }>("GET", "/store/count")).count,
    head: () => store.head(),
    close: async () => {},
  };
}
