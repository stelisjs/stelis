import { describe, expect, test } from "vitest";
import { parseFlags } from "../../src/cli/args.js";

describe("parseFlags", () => {
  test("reads `--name value` and `--name=value` pairs, and positionals", async () => {
    const { positionals, flags } = parseFlags(["t-1", "--repo", "web", "--branch=feat-x"]);

    expect(positionals).toEqual(["t-1"]);
    expect(Object.fromEntries(flags)).toEqual({ repo: "web", branch: "feat-x" });
  });

  test("keeps a value that a shell would leave quoted", async () => {
    const { flags } = parseFlags(["--keep", "yes, keep both --sides"]);

    expect(flags.get("keep")).toBe("yes, keep both --sides");
  });

  test("keeps an empty value rather than treating the flag as bare", async () => {
    const { flags } = parseFlags(["--reason="]);

    expect(flags.get("reason")).toBe("");
  });

  test("refuses a flag with no value rather than filtering on nothing", async () => {
    expect(() => parseFlags(["--repo"])).toThrow(/"--repo" needs a value/);
    expect(() => parseFlags(["--repo", "--branch", "feat-x"])).toThrow(/"--repo" needs a value/);
  });

  test("refuses a repeated flag, either spelling", async () => {
    expect(() => parseFlags(["--repo", "web", "--repo=other"])).toThrow(/more than once/);
  });

  test("refuses a short flag, which no command here defines", async () => {
    expect(() => parseFlags(["-r", "web"])).toThrow(/long flags/);
  });
});
