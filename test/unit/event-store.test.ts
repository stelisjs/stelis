import { describe, expect, test } from "vitest";
import type { Pool } from "pg";
import { AppendConflictError, EventStore } from "../../src/event-store.js";

// A pool whose inserts always lose the version race, so an "any" writer keeps
// retrying until it exhausts MAX_ANY_ATTEMPTS.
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
