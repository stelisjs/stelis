import { describe, expect, test } from "vitest";
import { claimBody, taskFilters, taskQueryString } from "../filters.js";

const flags = (fields: Record<string, string>) => new Map(Object.entries(fields));

describe("taskFilters", () => {
  test("makes the caller's own flags strict", () => {
    const filters = taskFilters(flags({ repo: "web" }), { type: "rebase" });

    expect(filters).toEqual({ type: "rebase", strict: { repo: "web" }, lenient: {} });
  });

  test("makes inferred fields lenient, and leaves out what git could not say", () => {
    const filters = taskFilters(flags({}), { gitContext: { owner: "acme", repo: "web" } });

    expect(filters.strict).toEqual({});
    expect(filters.lenient).toEqual({ owner: "acme", repo: "web" });
  });

  test("a flag matching the inferred value stays strict", () => {
    const filters = taskFilters(flags({ repo: "web" }), {
      gitContext: { repo: "web", branch: "feat-x" },
    });

    expect(filters.strict).toEqual({ repo: "web" });
    expect(filters.lenient).toEqual({ branch: "feat-x" });
  });

  test("a flag contradicting the inferred value names both values", () => {
    expect(() => taskFilters(flags({ repo: "other" }), { gitContext: { repo: "web" } })).toThrow(
      /--repo "other".*"web"/,
    );
  });
});

describe("taskQueryString", () => {
  test("names the strict fields so the server can tell the two sets apart", () => {
    const query = taskQueryString({
      type: "rebase",
      strict: { repo: "web" },
      lenient: { branch: "feat-x" },
    });

    expect(Object.fromEntries(new URLSearchParams(query.slice(1)))).toEqual({
      type: "rebase",
      strict: "repo",
      repo: "web",
      branch: "feat-x",
    });
  });

  test("is empty when nothing narrows the list", () => {
    expect(taskQueryString({ strict: {}, lenient: {} })).toBe("");
  });

  // One parameter per strict field, so a field name carrying the delimiter a
  // single value would be split on stays one field.
  test("names each strict field separately", () => {
    const query = taskQueryString({ strict: { "a,b": "x", c: "y" }, lenient: {} });

    expect(new URLSearchParams(query.slice(1)).getAll("strict")).toEqual(["a,b", "c"]);
  });
});

describe("claimBody", () => {
  test("sends both filter sets, and the id when one was named", () => {
    const body = claimBody("t-1", { type: "rebase", strict: { repo: "web" }, lenient: {} });

    expect(body).toEqual({
      taskId: "t-1",
      type: "rebase",
      filters: { strict: { repo: "web" }, lenient: {} },
    });
  });
});
