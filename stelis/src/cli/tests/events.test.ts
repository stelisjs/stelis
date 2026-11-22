import { describe, expect, test } from "vite-plus/test";
import { eventsQueryString } from "../events.js";

const fields = (entries: Record<string, string>) =>
  new Map(Object.entries(entries));

describe("eventsQueryString", () => {
  test("repeats types and carries the payload filters beside them", () => {
    const query = eventsQueryString({
      types: ["PlanInCodeFinished", "PlanInCodeStarted"],
      last: 40,
      fields: fields({ key: "o/r#1" }),
    });

    const params = new URLSearchParams(query.slice(1));
    expect(params.getAll("types")).toEqual([
      "PlanInCodeFinished",
      "PlanInCodeStarted",
    ]);
    expect(params.get("limit")).toBe("40");
    expect(params.get("key")).toBe("o/r#1");
  });

  test("sends --from as the position cursor", () => {
    const query = eventsQueryString({
      types: [],
      from: 12,
      fields: fields({}),
    });

    expect(query).toBe("?from=12");
  });

  test("is empty when nothing narrows the read", () => {
    expect(eventsQueryString({ types: [], fields: fields({}) })).toBe("");
  });

  test("refuses a payload field named after a query parameter", () => {
    expect(() =>
      eventsQueryString({ types: [], fields: fields({ limit: "5" }) }),
    ).toThrow(/named "limit"/);
  });
});
