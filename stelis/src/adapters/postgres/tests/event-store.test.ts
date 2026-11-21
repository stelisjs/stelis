import { describe, expect, test } from "vite-plus/test";
import type { Pool } from "pg";
import { EventStore } from "../event-store.js";
import { AppendConflictError } from "../../../core/eventsourcing/errors/event-errors.js";

function alwaysConflictingPool(): Pool {
  async function query(sql: string) {
    if (/^\s*insert/i.test(sql)) {
      throw Object.assign(new Error("duplicate key"), { code: "23505" });
    }
    return { rows: [{ version: "0" }] };
  }
  return {
    async connect() {
      return { query, release() {} };
    },
    query,
  } as unknown as Pool;
}

describe("EventStore append contention", () => {
  test("throws AppendConflictError when 'any' retries are exhausted", async () => {
    const store = new EventStore(alwaysConflictingPool());
    const append = store.append({
      streamId: "cart-1",
      events: [{ type: "ItemAdded", payload: {}, metadata: {} }],
    });

    await expect(append).rejects.toBeInstanceOf(AppendConflictError);
    await append.catch((err: AppendConflictError) => {
      expect(err.streamId).toBe("cart-1");
      expect(err).not.toHaveProperty("code");
    });
  });
});
