import { describe, expect, test } from "vitest";
import { checkpointingEnabled } from "../checkpoint.js";
import { statusOf } from "../git-checkpoint.js";

describe("statusOf", () => {
  test("reads the change from which side the file exists on", () => {
    expect(statusOf("file", true)).toBe("modified");
    expect(statusOf("file", false)).toBe("added");
    expect(statusOf("absent", true)).toBe("deleted");
  });

  // The link itself is the change, whatever it points at — and whether the target
  // is even there.
  test("counts a symlink as present", () => {
    expect(statusOf("symlink", true)).toBe("modified");
    expect(statusOf("symlink", false)).toBe("added");
  });

  // A path a commit added and a later one removed again: nothing to show either
  // side of, so it is no part of the checkpoint.
  test("says nothing about a file on neither side", () => {
    expect(statusOf("absent", false)).toBeUndefined();
  });
});

describe("checkpointingEnabled", () => {
  test("takes an explicit `false` without asking git anything", async () => {
    await expect(checkpointingEnabled("false")).resolves.toBe(false);
  });

  /**
   * The flag's value is optional, so a value that is neither `true` nor `false`
   * is a token commander took for one — `orchid claim --code-checkpoint <task-id>`
   * above all, where silently claiming some other task would be the alternative.
   */
  test("refuses a value that is not true or false", async () => {
    await expect(checkpointingEnabled("0199-abc")).rejects.toThrow("--code-checkpoint takes");
    await expect(checkpointingEnabled("")).rejects.toThrow("=true/=false");
  });
});
