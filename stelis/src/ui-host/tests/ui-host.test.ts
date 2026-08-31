import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { resolveUiEntrypoint } from "../ui-host.js";

const projectDir = fileURLToPath(new URL("../../../test/fixtures/ui-project", import.meta.url));

describe("resolveUiEntrypoint", () => {
  test("resolves a relative path against the project", () => {
    const resolved = resolveUiEntrypoint("./ui/items", projectDir);

    expect(resolved.appName).toBe("items");
    expect(resolved.root).toBe(`${projectDir}/ui/items`);
    expect(resolved.problem).toBeUndefined();
  });

  test("resolves a package specifier into node_modules", () => {
    const resolved = resolveUiEntrypoint("demo-ui", projectDir);

    expect(resolved.appName).toBe("demo-ui");
    expect(resolved.root).toBe(`${projectDir}/node_modules/demo-ui`);
  });

  // The dashboard's own entrypoint: the name a UI is served under is the last
  // segment, not the package.
  test("names a package subdirectory after the subdirectory", () => {
    expect(resolveUiEntrypoint("event-stelis/dashboard", projectDir).appName).toBe("dashboard");
  });

  test("reports a path that is not there without throwing", () => {
    const resolved = resolveUiEntrypoint("./ui/gone", projectDir);

    expect(resolved.root).toBeUndefined();
    expect(resolved.problem).toContain("./ui/gone");
  });

  test("reports a package that is not installed", () => {
    const resolved = resolveUiEntrypoint("not-installed-ui", projectDir);

    expect(resolved.root).toBeUndefined();
    expect(resolved.problem).toContain("node_modules");
  });

  // A directory that exists but is not a Vite root fails at resolution rather
  // than as a 404 on every request once it is being served.
  test("reports a directory with no index.html", () => {
    const resolved = resolveUiEntrypoint("./ui", projectDir);

    expect(resolved.root).toBeUndefined();
    expect(resolved.problem).toContain("index.html");
  });
});
