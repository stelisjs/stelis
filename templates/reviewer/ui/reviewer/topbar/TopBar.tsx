import { useEffect } from "react";
import {
  Columns2,
  FoldVertical,
  FolderGit2,
  Layers,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Route,
  Rows2,
  Sun,
  UnfoldVertical,
  X,
} from "lucide-react";
import type { Review } from "../../../events/projection.ts";
import type { Mode } from "../../../events/schema.ts";
import { guidesSidebar } from "../guides/GuidesSidebar.tsx";
import { StatusDot } from "../shared/ChunkControls.tsx";
import type { ThemePreference } from "../shared/theme.ts";
import { selectedRanges, currentReview, reviewsByDate } from "../store/selectors.ts";
import type { Load, State } from "../store/state.ts";
import { useCommands, useStore } from "../store/store.ts";

export function currentLoad(state: State): Load {
  const { reviewId } = state.app;
  return (reviewId && state.topbar.loads[reviewId]) || { loading: false };
}

const CHECK_EVERY_MS = 60_000;

export function newCommits(state: State): boolean {
  const review = currentReview(state);
  const head = review && state.topbar.heads[review.reviewId];
  const loaded = review?.snapshot?.parts[0]?.trees.additions;
  return review?.mode === "pr" && !!head && !!loaded && head !== loaded;
}

function SyncButton({ review }: { review: Review }) {
  const behind = useStore(newCommits);
  const { loading } = useStore(currentLoad);
  const { CheckForCommits, ReloadDiff } = useCommands();
  const { reviewId, mode } = review;
  useEffect(() => {
    if (mode !== "pr") return;
    const check = () => CheckForCommits({ reviewId });
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [CheckForCommits, reviewId, mode]);
  if (!behind || loading) return null;
  return (
    <button
      className="primary sync-button"
      onClick={() => ReloadDiff({ reviewId })}
      title="The pull request has commits the loaded diff does not show"
    >
      New commits · Sync
    </button>
  );
}

function GuideButton() {
  const shown = useStore((state) => state.topbar.prefs.guides === "show");
  const { dot } = useStore(guidesSidebar);
  const { ChangePrefs } = useCommands();
  const label = shown ? "Hide the guides" : "Show the guides";
  return (
    <button
      className="icon-button guide-button"
      onClick={() => ChangePrefs({ prefs: { guides: shown ? "hide" : "show" } })}
      aria-pressed={shown}
      aria-label={label}
      title={label}
    >
      <Route size={16} />
      <StatusDot status={dot} />
    </button>
  );
}

function newReviewShown(state: State): boolean {
  return state.topbar.newReview.open ?? Object.keys(state.reviews.reviews).length === 0;
}

export function reviewLabel(review: Review): string {
  const name = review.repo.split("/").filter(Boolean).at(-1) ?? review.repo;
  if (review.mode === "commit") return `${name} · ${review.refs.commit?.slice(0, 10)}`;
  if (review.mode === "range") return `${name} · ${review.refs.base}...${review.refs.head}`;
  if (review.mode === "pr")
    return [`${name} · #${review.refs.pr}`, review.pullRequest?.title].filter(Boolean).join(" ");
  return `${name} · working tree`;
}

const THEMES: { id: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System theme", Icon: Monitor },
  { id: "light", label: "Light theme", Icon: Sun },
  { id: "dark", label: "Dark theme", Icon: Moon },
];

function RefInput({
  label,
  name,
  options,
}: {
  label: string;
  name: string;
  options: { value: string; label: string }[];
}) {
  const list = `review-${name}`;
  return (
    <label className="field">
      <span>{label}</span>
      <input name={name} list={list} required />
      <datalist id={list}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </datalist>
    </label>
  );
}

function NewReview() {
  const { repo, mode, refs, busy, error } = useStore((state) => state.topbar.newReview);
  const { ChooseMode, CloseNewReview, ListRepoRefs, StartReview } = useCommands();
  const branches = refs.branches.map((name) => ({ value: name, label: name }));
  const commits = refs.commits.map(({ sha, subject }) => ({ value: sha, label: subject }));
  const pulls = refs.pulls.map(({ number, title }) => ({ value: String(number), label: title }));
  return (
    <form
      className="new-review"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const field = (name: string) => (form.get(name) as string | null) || undefined;
        const pr = field("pr")?.replace(/^#/, "");
        StartReview({
          repo: field("repo") ?? "",
          mode,
          refs: {
            commit: field("commit"),
            base: field("base"),
            head: field("head"),
            pr: pr ? Number(pr) : undefined,
          },
        });
      }}
    >
      <label className="field repo">
        <span>Repository</span>
        <input
          name="repo"
          defaultValue={repo}
          placeholder={mode === "working" ? "/absolute/path/to/repo" : "owner/name"}
          onBlur={(event) => ListRepoRefs({ repo: event.target.value })}
          required
        />
      </label>
      <label className="field">
        <span>Mode</span>
        <select value={mode} onChange={(event) => ChooseMode({ mode: event.target.value as Mode })}>
          <option value="working">Working tree</option>
          <option value="commit">One commit</option>
          <option value="range">Between branches</option>
          <option value="pr">Pull request</option>
        </select>
      </label>
      {mode === "commit" && <RefInput label="Commit" name="commit" options={commits} />}
      {mode === "pr" && <RefInput label="Pull request" name="pr" options={pulls} />}
      {mode === "range" && (
        <>
          <RefInput label="Base" name="base" options={branches} />
          <RefInput label="Head" name="head" options={branches} />
        </>
      )}
      <button type="submit" className="primary" disabled={busy}>
        Open
      </button>
      <button type="button" onClick={CloseNewReview}>
        Cancel
      </button>
      {error && (
        <span className="form-error" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}

export function TopBar() {
  const reviews = useStore(reviewsByDate);
  const review = useStore(currentReview);
  const { diffStyle, unmodified, theme } = useStore((state) => state.topbar.prefs);
  const { loading, failure: loadFailure } = useStore(currentLoad);
  const selection = useStore((state) => selectedRanges(state).length);
  const creating = useStore(newReviewShown);
  const { ChangePrefs, ClearSelection, CloseNewReview, OpenNewReview, ReloadDiff, SelectReview } =
    useCommands();
  const nextTheme =
    THEMES[(THEMES.findIndex((option) => option.id === theme) + 1) % THEMES.length]!;
  const current = THEMES.find((option) => option.id === theme) ?? THEMES[0]!;
  const error = loadFailure ?? review?.loadError;
  return (
    <header className="top-bar">
      <div className="top-left">
        <FolderGit2 size={18} aria-hidden />
        <select
          className="review-picker"
          aria-label="Review"
          value={review?.reviewId ?? ""}
          onChange={(event) => SelectReview({ reviewId: event.target.value })}
        >
          <option value="" disabled>
            {reviews.length ? "Choose a review" : "No reviews yet"}
          </option>
          {reviews.map((item) => (
            <option key={item.reviewId} value={item.reviewId} title={item.dir}>
              {reviewLabel(item)}
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          onClick={() => review && ReloadDiff({ reviewId: review.reviewId })}
          disabled={!review || loading}
          aria-label="Reload"
          title={review?.mode === "pr" ? "Sync with the pull request on GitHub" : "Reload the diff"}
        >
          <RefreshCw size={16} className={loading ? "spin" : undefined} />
        </button>
        <button
          className="icon-button"
          onClick={creating ? CloseNewReview : OpenNewReview}
          aria-label="New review"
          title="New review"
        >
          <Plus size={16} />
        </button>
        <GuideButton />
        {review && <SyncButton key={review.reviewId} review={review} />}
        {error && (
          <span className="load-error" role="alert" title={error}>
            {error}
          </span>
        )}
      </div>
      <div className="top-right">
        <button
          className="icon-button"
          onClick={() =>
            ChangePrefs({ prefs: { diffStyle: diffStyle === "split" ? "unified" : "split" } })
          }
          aria-label={diffStyle === "split" ? "Show unified" : "Show split"}
          title={diffStyle === "split" ? "Split view" : "Unified view"}
        >
          {diffStyle === "split" ? <Columns2 size={16} /> : <Rows2 size={16} />}
        </button>
        <button
          className="icon-button"
          onClick={() =>
            ChangePrefs({ prefs: { unmodified: unmodified === "show" ? "hide" : "show" } })
          }
          aria-label={unmodified === "show" ? "Hide unmodified lines" : "Show unmodified lines"}
          title={unmodified === "show" ? "Whole file" : "Changed lines only"}
        >
          {unmodified === "show" ? <UnfoldVertical size={16} /> : <FoldVertical size={16} />}
        </button>
        <button
          className="icon-button"
          onClick={() => ChangePrefs({ prefs: { theme: nextTheme.id } })}
          aria-label={`${current.label}; switch to ${nextTheme.label.toLowerCase()}`}
          title={current.label}
        >
          <current.Icon size={16} />
        </button>
        <span className="selection-count" title="Lines in the selection">
          <Layers size={16} aria-hidden />
          <span>{selection}</span>
          {selection > 0 && (
            <button
              className="icon-button"
              onClick={ClearSelection}
              aria-label="Clear the selection"
            >
              <X size={14} />
            </button>
          )}
        </span>
      </div>
      {creating && <NewReview />}
    </header>
  );
}
