import { describe, expect, test } from "vitest";
import { parseRemote } from "../../src/cli/git-context.js";

describe("parseRemote", () => {
  test("reads the SSH forms", async () => {
    expect(parseRemote("git@github.com:acme/web.git")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("git@github.com:acme/web")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("ssh://git@github.com/acme/web.git")).toEqual({
      owner: "acme",
      repo: "web",
    });
  });

  test("reads the HTTPS forms, trailing slash or not", async () => {
    expect(parseRemote("https://github.com/acme/web.git")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("https://github.com/acme/web/")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("https://token@github.com/acme/web")).toEqual({
      owner: "acme",
      repo: "web",
    });
  });

  test("infers nothing from a remote that names no owner", async () => {
    expect(parseRemote(undefined)).toBeUndefined();
    // Another checkout on this machine: a path, not a hosted repository, in
    // either spelling git accepts for one.
    expect(parseRemote("/home/dev/web")).toBeUndefined();
    expect(parseRemote("file:///home/dev/web")).toBeUndefined();
    expect(parseRemote("https://github.com/web")).toBeUndefined();
  });
});
