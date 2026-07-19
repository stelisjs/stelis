# Issue 16 — Code checkpoints: server side

## Goal

The server half of code checkpoints: multipart upload, `.changes/` storage, `/changes/` statics, and the `orchid.CodeCheckpointed` event.

## Context

plan.md §7b. Purpose: UIs get real before/after file contents for a task's changes without git access. Events carry refs only.

## Scope / Deliverables

- System event def (extends issue 7's set):
  `orchid.CodeCheckpointed { taskId, phase: "claim" | "success" | "fail", baseSha, commits?: [{ sha, message, files }], files: [{ path, status, before?, after?, skipped?: { reason } }] }` — `before`/`after` are **refs** (URL paths under `/changes/`), never contents.
- `POST /api/tasks/:id/checkpoint` — multipart upload:
  - Fields: `phase`, `baseSha`, `commits` (JSON, success/fail phase only); file parts named with target side + repo-relative path (e.g. `before:src/x.ts`).
  - Server writes contents under the orchid project's `.changes/<task-id>/before/<path>` and `.changes/<task-id>/after/<path>` (path-traversal hardened: reject absolute paths and `..` segments).
  - **Size caps**: per-file cap (default 1 MiB) and binary detection (null-byte sniff) — capped/binary files are not stored; they appear in the event's `files` with `skipped: { reason }`.
  - On success appends `orchid.CodeCheckpointed` (envelope `taskId`, causation chained to the triggering lifecycle event when the CLI provides it, pipelineId copied from the task).
  - Task must exist and be non-terminal for `phase: "claim"`; terminal allowed for success/fail phase (the completion just happened).
  - Multipart parsing: implement minimally over `node:http` or use a single small parsing dep — decide in-issue, document the choice.
- `GET /changes/<task-id>/(before|after)/<path>` — statics serving the stored contents (correct content-type best-effort, `no-store` off, path-hardened).
- `.changes/` location: resolved relative to the orchid project root (where `config.ts` lives); ensured gitignored in templates (issues 22–23).

## Out of scope

CLI-side git collection and flags (issue 17); UI diff rendering (dev-workflow/dashboard, issues 21/23).

## Acceptance criteria

Integration tests over real HTTP:
- Claim-phase upload of two files → contents readable back via `/changes/...` byte-identical; `CodeCheckpointed` event in the log carries refs matching those URLs and no file contents.
- Success-phase upload with `commits` JSON lands `commits` in the event.
- Oversized file and binary file are skipped with reasons in the event, others stored.
- `path` containing `..` → 400, nothing written outside `.changes/`.

## Depends on

Issues 7, 11, 12.
