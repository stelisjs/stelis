import { describe, expect, test } from "vitest";
import { parseData } from "../complete.js";

describe("parseData", () => {
  test("takes the outcome's fields, and no --data as no fields", () => {
    expect(parseData(`{"sha": "abc123", "conflicts": 2}`)).toEqual({ sha: "abc123", conflicts: 2 });
    expect(parseData(undefined)).toEqual({});
  });

  test("reports JSON the shell mangled as the parse failure it is", () => {
    expect(() => parseData(`{sha: abc123}`)).toThrow("not valid JSON");
  });

  // An outcome is fields merged over the task's input, so anything else could
  // only be rejected less clearly by the schema.
  test("refuses data that is not an object of fields", () => {
    expect(() => parseData(`["abc123"]`)).toThrow("an array");
    expect(() => parseData(`"abc123"`)).toThrow("a string");
    expect(() => parseData("null")).toThrow("null");
  });
});
