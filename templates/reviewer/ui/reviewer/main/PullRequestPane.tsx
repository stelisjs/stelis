import { ExternalLink, GitPullRequest } from "lucide-react";
import type { PullRequest } from "../../../events/schema.ts";
import { Markdown } from "../shared/Markdown.tsx";

export function PullRequestPane({ pullRequest }: { pullRequest: PullRequest }) {
  const { number, title, body, url, author, base, head } = pullRequest;
  return (
    <section className="chunk-pane">
      <header className="chunk-header">
        <GitPullRequest size={16} aria-hidden />
        <strong>{title}</strong>
        <span className="muted">#{number}</span>
        <a
          className="icon-button close"
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label="Open on GitHub"
          title={url}
        >
          <ExternalLink size={16} />
        </a>
      </header>
      <div className="pull-request">
        <p className="muted">
          {author} wants to merge <code>{head}</code> into <code>{base}</code>
        </p>
        {body.trim() ? <Markdown text={body} /> : <p className="muted">No description provided.</p>}
      </div>
    </section>
  );
}
