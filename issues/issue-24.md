# Issue 24 — End-to-end integration suite, docs, publish readiness

## Goal

Confidence and shipping: the full-path integration suite from plan §15, real docs, and a publishable package.

## Context

plan.md §15 (testing tiers), §17 step 8 (polish), §2 (packaging).

## Scope / Deliverables

- **Full-path integration suite** (real Postgres + the actual built CLI binary against a running server — the plan §15 integration tier, as one coherent scenario suite rather than per-issue slices):
  - Golden path: `orchid create` (packed package) → `start` → feeder event → pipeline spawn → `claim` (git-context) → `ask`/`answer` → `success` with checkpoints → next pipeline stage → `ReadyForReview`.
  - Restart chapter: kill the server mid-pipeline with a claimed task → restart → task still claimed/answerable, pipeline flagged abandoned, late `orchid success` exits 0 and dashboard data shows the orphaned outcome.
  - Concurrency chapter: two parallel `orchid claim` invocations, one task.
- **Docs**:
  - Root `README.md`: what orchid is (the two-verb contract + composability principle), quickstart via `orchid create`, both templates' golden paths, CLI reference (plan §13 table), HTTP API reference, the worker-loop pattern.
  - Documented limitations (verbatim from plan §16): no event schema versioning (changing an event's shape can make old log entries unparseable), no auth, pipelines die on restart, no auto-spawn/`maxWorkers`, no `orchid emit` (and why — agent-reachable surface).
- **Publish readiness**:
  - `pnpm pack` audit: `files` contains exactly dist, templates, dashboard + react source; `exports` map correct for `.`, `./react`, `./dashboard`; bin works from a global-style install; `engines` enforced (`>=24`).
  - Fresh-machine test: install the packed tarball in a clean container, run the issue-22 smoke test from it.
  - Version `0.x`, changelog stub, license.
  - (Per plan §17: file the npm adoption request for the abandoned `orchid` name in parallel — a human task, note it in the PR description, nothing to build.)

## Out of scope

Anything in plan §16 (v0 exclusions); CI pipeline setup (add if trivial, but not a blocker for this issue).

## Acceptance criteria

- The three integration chapters pass against the packed package, not the source tree.
- `npm publish --dry-run` output audited: no stray files, all entrypoints resolvable.
- README instructions executed verbatim in a clean environment succeed through both templates' golden paths.

## Depends on

All previous issues (final).
