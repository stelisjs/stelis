import { cn } from "cn";
import { XIcon } from "lucide-react";
import { tagColor } from "../../shared/view.ts";

export function TagPill({
  tag,
  onRemove,
}: {
  tag: string;
  onRemove?: () => void;
}) {
  return (
    <span
      data-tag={tag}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-2 text-xs leading-none font-medium whitespace-nowrap",
        onRemove && "pr-0.5",
        tagColor(tag),
      )}
    >
      {tag}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove tag ${tag}`}
          className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
          onClick={onRemove}
        >
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}
