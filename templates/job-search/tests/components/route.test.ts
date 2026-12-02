import { expect, test } from "vitest";
import { pathOf, routeOf, type Route } from "../../ui/job-search/route.ts";

test("routeOf and pathOf round-trip a job tab, a file path and a session", () => {
  const routes: [string, Route][] = [
    ["/jobs/42", { page: "job", jobNum: 42, tab: "overview" }],
    ["/jobs/42/files", { page: "job", jobNum: 42, tab: "files" }],
    [
      "/jobs/42/files/research/glassdoor%20reviews.md",
      {
        page: "job",
        jobNum: 42,
        tab: "files",
        file: "research/glassdoor reviews.md",
      },
    ],
    ["/sessions/run-7", { page: "session", runId: "run-7" }],
  ];
  for (const [path, route] of routes) {
    expect(routeOf(path)).toEqual(route);
    expect(pathOf(route)).toBe(path);
  }
});
