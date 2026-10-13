import { useState, type FormEvent } from "react";
import { useStelisClient } from "stelisjs/react";
import {
  Columns2,
  FoldVertical,
  FolderGit2,
  Layers,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Rows2,
  Sun,
  UnfoldVertical,
  X,
} from "lucide-react";
import { ListRefs } from "../../commands/commands.ts";
import type { Review } from "../../events/projection.ts";
import type { Mode, Refs } from "../../events/schema.ts";
import type { DiffStyle, Unmodified } from "./DiffPane.tsx";
import type { ThemePreference } from "./theme.ts";

interface RepoRefs {
  branches: string[];
  commits: { sha: string; subject: string }[];
}

export function reviewLabel(review: Review): string {
  const name = review.repo.split("/").filter(Boolean).at(-1) ?? review.repo;
  if (review.mode === "commit") return `${name} · ${review.refs.commit?.slice(0, 10)}`;
  if (review.mode === "range") return `${name} · ${review.refs.base}...${review.refs.head}`;
  return `${name} · working tree`;
}

const THEMES: { id: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System theme", Icon: Monitor },
  { id: "light", label: "Light theme", Icon: Sun },
  { id: "dark", label: "Dark theme", Icon: Moon },
];

function RefInput({
  label,
  value,
  onChange,
  options,
  list,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  list: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        list={list}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required
      />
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

function NewReview({
  onOpen,
  onCancel,
}: {
  onOpen: (repo: string, mode: Mode, refs: Refs) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const client = useStelisClient();
  const [repo, setRepo] = useState(() => localStorage.getItem("reviewer.repo") ?? "");
  const [mode, setMode] = useState<Mode>("working");
  const [refs, setRefs] = useState<Refs>({});
  const [known, setKnown] = useState<RepoRefs>({ branches: [], commits: [] });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const loadRefs = async () => {
    if (!repo.startsWith("/")) return;
    const outcome = await client
      .send(ListRefs.create({ repo }), { await: true })
      .catch(() => undefined);
    if (outcome?.status === "done") {
      setKnown(outcome.result as unknown as RepoRefs);
      setError(undefined);
    } else setError(outcome?.reason ?? "Could not read the repository's refs.");
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    localStorage.setItem("reviewer.repo", repo);
    const failure = await onOpen(repo, mode, refs);
    setBusy(false);
    setError(failure);
  };
  const branches = known.branches.map((name) => ({ value: name, label: name }));
  const commits = known.commits.map(({ sha, subject }) => ({ value: sha, label: subject }));
  return (
    <form className="new-review" onSubmit={(event) => void submit(event)}>
      <label className="field repo">
        <span>Repository</span>
        <input
          value={repo}
          placeholder="/absolute/path/to/repo"
          onChange={(event) => setRepo(event.target.value)}
          onBlur={() => void loadRefs()}
          required
        />
      </label>
      <label className="field">
        <span>Mode</span>
        <select value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
          <option value="working">Working tree</option>
          <option value="commit">One commit</option>
          <option value="range">Between branches</option>
        </select>
      </label>
      {mode === "commit" && (
        <RefInput
          label="Commit"
          list="review-commits"
          value={refs.commit ?? ""}
          onChange={(commit) => setRefs({ ...refs, commit })}
          options={commits}
        />
      )}
      {mode === "range" && (
        <>
          <RefInput
            label="Base"
            list="review-base"
            value={refs.base ?? ""}
            onChange={(base) => setRefs({ ...refs, base })}
            options={branches}
          />
          <RefInput
            label="Head"
            list="review-head"
            value={refs.head ?? ""}
            onChange={(head) => setRefs({ ...refs, head })}
            options={branches}
          />
        </>
      )}
      <button type="submit" className="primary" disabled={busy}>
        Open
      </button>
      <button type="button" onClick={onCancel}>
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

export function TopBar({
  reviews,
  review,
  loading,
  loadFailure,
  diffStyle,
  unmodified,
  theme,
  basket,
  onSelect,
  onOpen,
  onReload,
  onDiffStyle,
  onUnmodified,
  onTheme,
  onClearBasket,
}: {
  reviews: readonly Review[];
  review?: Review;
  loading: boolean;
  loadFailure?: string;
  diffStyle: DiffStyle;
  unmodified: Unmodified;
  theme: ThemePreference;
  basket: number;
  onSelect: (reviewId: string) => void;
  onOpen: (repo: string, mode: Mode, refs: Refs) => Promise<string | undefined>;
  onReload: () => void;
  onDiffStyle: (style: DiffStyle) => void;
  onUnmodified: (unmodified: Unmodified) => void;
  onTheme: (theme: ThemePreference) => void;
  onClearBasket: () => void;
}) {
  const [creating, setCreating] = useState(reviews.length === 0);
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
          onChange={(event) => onSelect(event.target.value)}
        >
          <option value="" disabled>
            {reviews.length ? "Choose a review" : "No reviews yet"}
          </option>
          {reviews.map((item) => (
            <option key={item.reviewId} value={item.reviewId} title={item.repo}>
              {reviewLabel(item)}
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          onClick={onReload}
          disabled={!review || loading}
          aria-label="Reload"
          title="Reload the diff"
        >
          <RefreshCw size={16} className={loading ? "spin" : undefined} />
        </button>
        <button
          className="icon-button"
          onClick={() => setCreating(!creating)}
          aria-label="New review"
          title="New review"
        >
          <Plus size={16} />
        </button>
        {error && (
          <span className="load-error" role="alert" title={error}>
            {error}
          </span>
        )}
      </div>
      <div className="top-right">
        <button
          className="icon-button"
          onClick={() => onDiffStyle(diffStyle === "split" ? "unified" : "split")}
          aria-label={diffStyle === "split" ? "Show unified" : "Show split"}
          title={diffStyle === "split" ? "Split view" : "Unified view"}
        >
          {diffStyle === "split" ? <Columns2 size={16} /> : <Rows2 size={16} />}
        </button>
        <button
          className="icon-button"
          onClick={() => onUnmodified(unmodified === "show" ? "hide" : "show")}
          aria-label={unmodified === "show" ? "Hide unmodified lines" : "Show unmodified lines"}
          title={unmodified === "show" ? "Whole file" : "Changed lines only"}
        >
          {unmodified === "show" ? <UnfoldVertical size={16} /> : <FoldVertical size={16} />}
        </button>
        <button
          className="icon-button"
          onClick={() => onTheme(nextTheme.id)}
          aria-label={`${current.label}; switch to ${nextTheme.label.toLowerCase()}`}
          title={current.label}
        >
          <current.Icon size={16} />
        </button>
        <span className="basket" title="Lines waiting in the selection basket">
          <Layers size={16} aria-hidden />
          <span>{basket}</span>
          {basket > 0 && (
            <button
              className="icon-button"
              onClick={onClearBasket}
              aria-label="Clear the selection basket"
            >
              <X size={14} />
            </button>
          )}
        </span>
      </div>
      {creating && (
        <NewReview
          onCancel={() => setCreating(false)}
          onOpen={async (repo, mode, refs) => {
            const failure = await onOpen(repo, mode, refs);
            if (!failure) setCreating(false);
            return failure;
          }}
        />
      )}
    </header>
  );
}
