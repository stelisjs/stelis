import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { projection } from "../../../../core/eventsourcing/definitions/projection.js";
import { resolveUiEntrypoint, servedSettings } from "../ui-host.js";

const projectDir = fileURLToPath(
  new URL("../../../../../test/fixtures/ui-project", import.meta.url),
);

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

  test("names a package subdirectory after the subdirectory, not the package", () => {
    expect(resolveUiEntrypoint("demo-ui/admin", projectDir).appName).toBe(
      "admin",
    );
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

  test("reports a directory with no index.html at resolution", () => {
    const resolved = resolveUiEntrypoint("./ui", projectDir);

    expect(resolved.root).toBeUndefined();
    expect(resolved.problem).toContain("index.html");
  });
});

describe("servedSettings", () => {
  const url = "http://localhost:1234";

  test("names the UI's entrypoint as its snapshot when it lists snapshots", () => {
    const page = projection(["Added"], {
      initial: () => 0,
      reduce: (count) => count + 1,
    });
    const entry = { port: 0, entrypoint: "./ui/app", snapshots: { page } };
    expect(servedSettings(entry, url)).toEqual({ url, snapshot: "./ui/app" });
  });

  test("leaves the snapshot out for a UI without snapshots", () => {
    expect(servedSettings({ port: 0, entrypoint: "./ui/app" }, url)).toEqual({
      url,
    });
  });

  test("leaves the URL out for a page that calls its own origin", () => {
    expect(servedSettings({ port: 0, entrypoint: "./ui/app" })).toEqual({});
  });
});
