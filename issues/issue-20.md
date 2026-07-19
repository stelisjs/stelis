# Issue 20 — In-process UI serving (Vite middleware, entrypoint resolution)

## Goal

`orchid start` serves every `config.ui` entry on its own port via Vite middleware mode — package specifiers and relative paths through one shared path, failures isolated.

## Context

plan.md §11 (serving/composability), §12 (ui config), workflow.md "ui". The dashboard (issue 21) is just another entry — nothing here may special-case it.

## Scope / Deliverables

- Entrypoint resolution, one shared function:
  - Relative path (`./ui/issues`) → directory in the user repo.
  - Package specifier (`event-orchid/dashboard`) → resolved into `node_modules` (via `import.meta.resolve` / `createRequire`), landing on a directory containing an `index.html` Vite root.
  - Both resolve to `{ root, appName }`; unresolvable → startup warning, that entry marked down, orchid still boots.
- Per-entry serving in `orchid start` (fills the issue-13 seam):
  - One Vite dev server in **middleware mode** per entry (`appType: "spa"`, `server.middlewareMode: true`, root = resolved root), mounted on its own `node:http` server on the entry's port.
  - Injected config: `define`/env so `VITE_ORCHID_URL` defaults to the orchid server URL (`http://localhost:<config.port>`), and the app name (for emit source-tagging, issue 19).
  - Dependency resolution must work for package-shipped UIs whose deps (react, etc.) live in `event-orchid`'s own dependency tree — configure `resolve`/`fs.allow` so Vite can serve files and resolve imports from the package directory. This is the hard part; prove it with a package-style fixture.
- **Failure isolation**: a UI whose Vite server fails to create or that throws per-request degrades to "that URL is down" (503 + console warning) — never crashes or wedges orchid. Lazy/async startup so a broken UI doesn't block boot.
- Startup summary (issue 13) now lists each UI's URL; `orchid start` shutdown closes Vite servers.
- Standalone (undeclared) UIs need no code here — they run their own `vite` with `VITE_ORCHID_URL`; document the convention in the template READMEs (issues 22–23).

## Out of scope

The dashboard app itself (issue 21); building/bundling UIs for production (v0 serves dev-mode only).

## Acceptance criteria

Integration tests against a booted `orchid start` with two UI entries — one relative-path fixture app, one package-style fixture (inside a fake `node_modules`):
- Both ports serve their `index.html`; the relative app's `useProjection` fixture (issue 19) loads its module graph (200 on the transformed entry module).
- The package-style app resolves an import of `event-orchid/react` and `react` through the package tree.
- A UI entry pointing at a nonexistent path: orchid boots, that port (if reachable) returns 503, the orchid API is unaffected.
- Killing orchid closes the UI ports.

## Depends on

Issues 13, 19.
