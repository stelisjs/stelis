import { describe, expect, test } from "vitest";
import { parseRemote } from "../git-context.js";

describe("parseRemote", () => {
  test("reads the SSH forms", () => {
    expect(parseRemote("git@github.com:acme/web.git")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("git@github.com:acme/web")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("ssh://git@github.com/acme/web.git")).toEqual({
      owner: "acme",
      repo: "web",
    });
  });

  test("reads the HTTPS forms, trailing slash or not", () => {
    expect(parseRemote("https://github.com/acme/web.git")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("https://github.com/acme/web/")).toEqual({ owner: "acme", repo: "web" });
    expect(parseRemote("https://token@github.com/acme/web")).toEqual({
      owner: "acme",
      repo: "web",
    });
  });

  test("infers nothing from a remote that names no owner", () => {
    expect(parseRemote(undefined)).toBeUndefined();
    // Another checkout on this machine: a path, not a hosted repository, in
    // either spelling git accepts for one.
    expect(parseRemote("/home/dev/web")).toBeUndefined();
    expect(parseRemote("file:///home/dev/web")).toBeUndefined();
    expect(parseRemote("https://github.com/web")).toBeUndefined();
    // A Windows drive letter, which is a colon that names no host.
    expect(parseRemote("C:/dev/web")).toBeUndefined();
    expect(parseRemote("C:\\dev\\web")).toBeUndefined();
  });

  test("reads a host that is a bare name, as a local git server is", () => {
    expect(parseRemote("git@localhost:acme/web.git")).toEqual({ owner: "acme", repo: "web" });
  });
});
