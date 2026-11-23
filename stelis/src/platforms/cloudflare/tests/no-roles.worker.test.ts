import { exports } from "cloudflare:workers";
import { expect, test } from "vite-plus/test";

const URL = "https://notes.example.workers.dev";

test("a config without roles answers 401 without the token, and 200 with it from a log seeded on the first start", async () => {
  const refused = await exports.default.fetch(`${URL}/api/events`);
  const allowed = await exports.default.fetch(`${URL}/api/events`, {
    headers: { authorization: "Bearer secret" },
  });

  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({
    error: {
      code: "unauthenticated",
      message:
        "This API has no `roles`, so it answers only requests that carry STELIS_TOKEN.",
    },
  });
  expect(allowed.status).toBe(200);
  const { events } = (await allowed.json()) as {
    events: { type: string; payload: unknown }[];
  };
  expect(events.map(({ type, payload }) => ({ type, payload }))).toEqual([
    { type: "Noted", payload: { text: "first" } },
  ]);
});
