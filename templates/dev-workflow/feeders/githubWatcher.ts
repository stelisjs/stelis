// A feeder brings outside-world facts onto the bus. This one watches GitHub for
// issues labeled `orchid` and emits an `IssueReady` for each new one.
//
// The seen-set comes from history, not from process memory — replaying its own
// past output before going live is how a feeder deduplicates across restarts, and
// it is what `events.read` is for.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { defineFeeder } from "event-orchid";
import { IssueReady } from "../events/events.ts";

const LABEL = "orchid";
const EVERY_MS = 30_000;

// Both listings default to 30 per page, which would leave the tail of a longer
// list permanently unseen — the issues ahead of it stay open and labeled, so they
// keep filling the page.
// ponytail: one page of 100, no pagination. Paginate if a repository really keeps
// more than 100 issues labeled `orchid` open at once.
const PER_PAGE = 100;

const run = promisify(execFile);

interface Issue {
  number: number;
  title: string;
}

export const githubWatcher = defineFeeder({
  name: "githubWatcher",
  start: async ({ emit, events, signal }) => {
    const { owner, repo } = watchedRepo();

    // Keyed by repository too, not by issue number alone: one log can outlive a
    // change of `GITHUB_REPO`, and issue #7 of another repository is another issue.
    const seen = new Set<string>();
    for await (const past of events.read({ types: [IssueReady.name] })) {
      if (IssueReady.is(past)) seen.add(key(past.payload));
    }

    while (!signal.aborted) {
      for (const issue of await labeledIssues(owner, repo)) {
        const id = key({ owner, repo, number: issue.number });
        if (seen.has(id)) continue;
        seen.add(id);
        await emit(
          IssueReady.create({ owner, repo, number: issue.number, title: issue.title }),
        );
      }
      await sleep(EVERY_MS, signal);
    }
  },
});

// What an issue is deduplicated by, in the seen-set and in history alike.
function key(issue: { owner: string; repo: string; number: number }): string {
  return `${issue.owner}/${issue.repo}#${issue.number}`;
}

// Which repository to watch. A feeder that cannot say has nothing to poll, so it
// crashes with the reason rather than polling nothing forever.
function watchedRepo(): { owner: string; repo: string } {
  const [owner, repo, ...rest] = (process.env.GITHUB_REPO ?? "").split("/");
  if (!owner || !repo || rest.length > 0) {
    throw new Error(
      'Set GITHUB_REPO to the repository to watch, as "owner/repo" ' +
        `(got ${JSON.stringify(process.env.GITHUB_REPO ?? null)}).`,
    );
  }
  return { owner, repo };
}

// `gh` when it is on PATH, since it already holds the user's credentials; the REST
// API with `GITHUB_TOKEN` otherwise.
async function labeledIssues(owner: string, repo: string): Promise<Issue[]> {
  return (await ghIssues(owner, repo)) ?? (await apiIssues(owner, repo));
}

async function ghIssues(owner: string, repo: string): Promise<Issue[] | undefined> {
  try {
    const { stdout } = await run("gh", [
      "issue",
      "list",
      "--repo",
      `${owner}/${repo}`,
      "--label",
      LABEL,
      "--state",
      "open",
      "--limit",
      String(PER_PAGE),
      "--json",
      "number,title",
    ]);
    return JSON.parse(stdout) as Issue[];
  } catch (err) {
    // No `gh` installed is the one failure that means "try the other way". A gh
    // that ran and refused (no auth, no such repo) is a real error to report.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

async function apiIssues(owner: string, repo: string): Promise<Issue[]> {
  const token = process.env.GITHUB_TOKEN;
  if (token === undefined) {
    throw new Error(
      "No `gh` on PATH and no GITHUB_TOKEN in the environment: install the GitHub " +
        "CLI or set a token with read access to the repository's issues.",
    );
  }

  const url = new URL(`https://api.github.com/repos/${owner}/${repo}/issues`);
  url.searchParams.set("state", "open");
  url.searchParams.set("labels", LABEL);
  url.searchParams.set("per_page", String(PER_PAGE));

  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} for ${url.pathname}.`);
  }

  const listed = (await response.json()) as (Issue & { pull_request?: unknown })[];
  // This endpoint counts pull requests as issues; `gh issue list` does not.
  return listed.filter((issue) => issue.pull_request === undefined);
}

// Leaves the wait on the shutdown signal, so `orchid start` stops without waiting
// out the interval. A signal that aborted while the emit above was in flight has
// no `abort` event left to fire, so it is checked rather than only listened for.
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
