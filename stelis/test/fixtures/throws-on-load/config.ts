// Simulates a project's config.ts throwing at module-evaluation time (e.g. a
// misconfigured import or a top-level assertion), which must surface as-is
// rather than being misattributed to a Node-version problem.
throw new Error("boom from config.ts");
